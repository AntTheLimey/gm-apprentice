#!/usr/bin/env python3
"""File the map pictures found inside notes as maps of their place.

    map_split.py VAULT [NOTE ...] [--write]

Reads every note that is not itself a map (or only the NOTEs given) for
embedded pictures (`![[harbour-plan.png]]`) that look like map plates, and
files each as a map Document, as `gma map-new` does: `<Name>.md` for the
players, `<Name> (GM).md` for the GM's, both `canon_status: DRAFT`. The
picture stays where it is. A plate looks like a map when two or more of
these hold (`plate_reasons`), one of them a word: its file name says map,
plan, chart, deck, layout or plate; so does its alt text; so does the
heading it sits under; so does the text on its line (`**Deck plan:**
![[...]]`); the note is a Location; it is at least 2000 px on its long
side; a twin picture with a GM, Keeper or players marker in its name
exists. A picture whose file name says scene or portrait is an
illustration, never a plate (AI scene art is often 1536 px and shows a
map on a table).

A picture marked for the players (`-player`, `-players`) whose GM-marked
twin exists is the players' half wherever it sits: the GM drew it for
them. Otherwise a plate is the GM's when it sits in a gm-only block or a
hidden section (`## GM Notes`), in a note the players' site leaves out
(`publish: false`, a stub's dropped section, off the publish list), or its
name has a GM or Keeper marker; when that cannot be told (no site to ask,
say), it is taken as the GM's, with one WARNING. A GM plate and a players'
one whose names match without the marker are filed as a pair
(`player_version`, `keeper_overlay: false`).

A players' map publishes only when the built player site already shows
that very picture (the publish tool's `leaks pictures`, by vault path): it
goes on the publish list when the vault keeps one (a WARNING when the site
hides drafts). Any other players' map is filed `publish: false`, and the
GM opens it up.

`map_of` is the note the plate was found in when that is a Location, and
the embed line is then taken out of the Location (the place page lists its
maps), when no player page loses the picture: its map publishes now, or
the player site does not show it at all; else it stays, with a WARNING. A
picture embedded in two or more notes, or in a note that is not a
Location, is filed once with a blank `map_of` and a WARNING row, for the
GM (campaign-qa reports a blank `map_of` too). A picture that is already a
map's picture, embedded in the Location its `map_of` names (of the NOTEs
given), has the embed taken out by the same rule.

Rows: WOULD-CREATE / WOULD-REMOVE / WOULD-PUBLISH / WARNING (CREATED / REMOVED /
PUBLISHED when written). It previews unless --write is given. Exit 2 on a refusal.
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vault_write as vw  # noqa: E402
import vaultlib as vl  # noqa: E402
from map_new import image_size, note_text  # noqa: E402
from maplib import (FILE_NAME_BAD_RE, MD_EMBED_RE,  # noqa: E402
                    PLATE_EXTS, documents_folder, is_map, link_for,
                    picture_target, resolve_note_link, resolve_picture,
                    vault_pictures, vault_notes)

EMBED_RE = re.compile(r"!\[\[([^\]\n|#]+)(?:#[^\]\n|]*)?(?:\|([^\]\n]*))?\]\]")
# Whole words only ("Mapalo", "planet", "flowchart", "faceplates" are not
# maps); "floor" alone is a storey or a ballroom, so only "floor plan" counts,
# through "plan".
MAP_WORD_RE = re.compile(
    r"(?<![a-z])(?:map|plan|chart|deck|layout|plate)s?(?![a-z])", re.I)
# A picture named as an illustration is never a plate.
ART_WORD_RE = re.compile(r"(?<![a-z])(?:scene|portrait)s?(?![a-z])", re.I)
PLAYER_MARK_RE = re.compile(r"(?<![a-z])players?(?![a-z])", re.I)
GM_MARK_RE = re.compile(
    r"[\s_\-.]*[(\[]?(?<![a-z0-9])(?:gm|keeper)(?![a-z0-9])[)\]]?[\s_\-.]*",
    re.I)
BIG_SIDE = 2000
WORD_REASONS = ("name", "alt", "heading", "caption")
NEEDED = 2

# The recogniser, as data: (reason, test). A test takes the plate's facts.
# Tuning it (Task D4) is a change to this table and NEEDED.
RULES: list[tuple[str, str]] = [
    ("name", "file name says map, plan, chart, deck, layout or plate"),
    ("alt", "alt text says so"),
    ("heading", "under a heading that says so"),
    ("caption", "the text on its line says so"),
    ("place", "the note is a Location"),
    ("size", f"at least {BIG_SIDE} px on its long side"),
    ("twin", "a twin picture with a GM, Keeper or players marker exists"),
]


@dataclass
class Plate:
    note_rel: str
    embed_text: str
    image_rel: str
    keeper: bool
    score_reasons: list[str] = field(default_factory=list)
    lineno: int = 0
    whole_line: bool = False
    alt: str = ""


def has_gm_mark(stem: str) -> bool:
    return bool(re.search(r"(?<![a-z])(?:gm|keeper)(?![a-z])", stem, re.I))


def has_player_mark(stem: str) -> bool:
    return bool(PLAYER_MARK_RE.search(stem))


def base_stem(stem: str) -> str:
    """A picture's name without its GM, Keeper or players marker, folded."""
    return " ".join(re.split(r"[\s_\-]+", PLAYER_MARK_RE.sub(
        " ", GM_MARK_RE.sub(" ", stem)))).strip().casefold()


def plate_reasons(name: str, alt: str, heading: str,
                  size: tuple[int, int] | None, twin: bool,
                  caption: str = "", place: bool = False) -> list[str]:
    """Which RULES a picture meets, by reason name; empty when it is not a
    plate (fewer than NEEDED, no word among them, or named as art)."""
    if ART_WORD_RE.search(name):
        return []
    facts = {
        "name": bool(MAP_WORD_RE.search(name)),
        "alt": bool(MAP_WORD_RE.search(alt)),
        "heading": bool(MAP_WORD_RE.search(heading)),
        "caption": bool(MAP_WORD_RE.search(caption)),
        "place": place,
        "size": size is not None and max(size) >= BIG_SIDE,
        "twin": twin,
    }
    met = [reason for reason, _why in RULES if facts[reason]]
    if len(met) < NEEDED or not any(r in WORD_REASONS for r in met):
        return []
    return met


def _hidden_lines(text: str, sections: list[str] | None
                  ) -> dict[int, bool] | None:
    """Line number -> whether the players see that line; None when it
    cannot be told (the caller then takes every plate as the GM's)."""
    if sections is None:
        return None
    try:
        states, _problems = vl.scan_body(text, sections)
    except vl.PublishToolUnavailable:
        return None
    return {s.lineno: s.published for s in states}


def _published_notes(vault: Path) -> set[str] | None:
    """The notes the vault's site publishes, as its publish tool answers
    (publish list, left-out folders, drafts, `publish: false`); None when
    it cannot be asked (no site, no node)."""
    from tones import published_notes
    return published_notes(vault)


def _stub_shown(note: Any) -> dict[int, bool] | None:
    """For a `publish: stub` note, line number -> whether the stub keeps
    it; None when the publish tool cannot be asked."""
    body = list(vl.iter_body_lines(note.text))
    include = note.fm.get("publish_include_sections") or []
    if not isinstance(include, list):
        include = [include]
    try:
        kept = vl.stub_kept([line for _n, line in body], include)
    except vl.PublishToolUnavailable:
        return None
    return {n: k for (n, _line), k in zip(body, kept)}


def _filed_pictures(notes: list[Any], pics: dict[str, list[str]],
                    vault: Path) -> set[str]:
    """The pictures map notes already show (portrait and body embeds),
    resolved as the plates are, so a second run files none of them again."""
    filed: set[str] = set()
    for n in notes:
        if not is_map(n):
            continue
        targets = [m.group(1) for m in EMBED_RE.finditer(n.text)]
        targets += [m.group(2).strip().strip("<>")
                    for m in MD_EMBED_RE.finditer(n.text)]
        if n.fm.get("portrait"):
            targets.append(picture_target(str(n.fm["portrait"])))
        for t in targets:
            rel = resolve_picture(t, n.rel, pics, vault) if t else None
            if rel is not None:
                filed.add(rel)
    return filed


_ASK = object()
UNKNOWN_SITE = ("could not tell what the players' site shows (no site, or its "
                "publish tool could not be asked): every map is filed as a GM "
                "map; re-file one for players with gma map-new")


def find_plates(vault: Path, notes: list[str] | None = None,
                published: Any = _ASK) -> list[Plate]:
    """Every map plate embedded in a note that is not a map, and not yet
    filed as one. Keeper whenever the players' site would not show the
    line, or that cannot be told (fail closed)."""
    pics = vault_pictures(vault)
    sections = vl.hidden_sections(vault)
    if published is _ASK:
        published = _published_notes(vault)
    all_notes = vault_notes(vault)
    filed = _filed_pictures(all_notes, pics, vault)
    plates: list[Plate] = []
    for note in all_notes:
        if is_map(note) or (notes is not None and note.rel not in notes):
            continue
        mode = vl.publish_mode(note.fm)
        whole_note_hidden = mode == "none" or published is None or (
            vw.nfc(note.rel) not in published)
        stub: dict[int, bool] | None = {}
        if mode == "stub":
            stub = _stub_shown(note)
        seen = None
        heading = ""
        fence: str | None = None
        items = vl.ListState()
        for lineno, line in vl.iter_body_lines(note.text):
            fence, is_fence = vl.fence_step(line, fence, items=items)
            if fence is not None or is_fence:
                continue
            hm = vl.HEADING_RE.match(line)
            if hm:
                heading = hm.group(2)
                continue
            found = [(m.group(0), m.group(1), m.group(2) or "")
                     for m in EMBED_RE.finditer(line)]
            found += [(m.group(0), m.group(2).strip().strip("<>"),
                       m.group(1)) for m in MD_EMBED_RE.finditer(line)
                      if "://" not in m.group(2)]
            for embed, target, alt in found:
                if Path(target.strip()).suffix.lower() not in PLATE_EXTS:
                    continue
                rel = resolve_picture(target, note.rel, pics, vault)
                if rel is None or rel in filed:
                    continue
                stem = Path(rel).stem
                base = base_stem(stem)
                gm_twin = any(
                    has_gm_mark(Path(r).stem) != has_gm_mark(stem)
                    and base_stem(Path(r).stem) == base
                    for rs in pics.values() for r in rs if r != rel)
                caption = re.sub(r"[*_>#|:\-\u2014]", " ",
                                 line.replace(embed, " "))
                reasons = plate_reasons(
                    stem, alt, heading, image_size(vault / rel), gm_twin,
                    caption, vl.entity_type(note.fm) == "location")
                if not reasons:
                    continue
                if seen is None:
                    seen = _hidden_lines(note.text, sections)
                shown = seen.get(lineno) if seen is not None else None
                if stub is None or (mode == "stub"
                                    and stub.get(lineno) is not True):
                    shown = None
                for_players = (has_player_mark(stem) and gm_twin
                               and not has_gm_mark(stem))
                keeper = has_gm_mark(stem) or (not for_players and (
                    whole_note_hidden or shown is not True))
                plates.append(Plate(
                    note.rel, embed, rel, keeper, reasons, lineno,
                    line.strip() == embed, alt))
    return plates


# File-name tokens that say when, not what: ch3, s09, session17, 2026.
_NOISE_RE = re.compile(r"(?:ch|chapter|s|sc|session|v)?\d+[a-z]?", re.I)
_GENERIC = {"image", "img", "pasted", "untitled", "picture", "screenshot"}


def map_name(stem: str, alt: str = "", note_name: str = "") -> str:
    """A readable map name: alt text that says something, else the file
    name without markers and date-like tokens, its leading map word moved
    to the end ("map-hunt-camp-session17" -> "Hunt camp map"); a generic
    file name ("image.png") with no alt takes the note's name."""
    alt = " ".join(alt.split())
    if len(alt.split()) >= 2 and re.search(r"[a-z]", alt, re.I):
        words = alt.split()
    else:
        words = [w for w in re.split(r"[\s_\-]+", PLAYER_MARK_RE.sub(
            " ", GM_MARK_RE.sub(" ", stem))) if w and not _NOISE_RE.fullmatch(w)]
        if not words or all(w.casefold() in _GENERIC for w in words):
            words = (f"{note_name} map".split() if note_name else ["Map"])
        elif len(words) > 1 and MAP_WORD_RE.fullmatch(words[0]):
            words = words[1:] + [words[0].casefold()]
    base = FILE_NAME_BAD_RE.sub(" ", " ".join(words))
    base = " ".join(base.split()) or "Map"
    return base[:1].upper() + base[1:]


def _name(stem: str, taken: set[str], alt: str = "",
          note_name: str = "") -> str:
    base = map_name(stem, alt, note_name)
    name, n = base, 2
    def forms(nm: str) -> set[str]:
        return {vw.nfc(nm).casefold(), vw.nfc(f"{nm} (GM)").casefold()}
    while forms(name) & {vw.nfc(t) for t in taken}:
        name, n = f"{base} {n}", n + 1
    taken |= forms(name)
    return name


_OPEN_GM = re.compile(r"<!--\s*gm-only\s*-->", re.I)
_CLOSE_GM = re.compile(r"<!--\s*/gm-only\s*-->", re.I)


def _empty_fences(lines: list[str], drop: set[int]) -> set[int]:
    """The gm-only opener and closer lines left with nothing between them
    once `drop` is gone."""
    left = [i for i in range(len(lines)) if i not in drop]
    out: set[int] = set()
    for a, b in zip(left, left[1:]):
        if (_OPEN_GM.fullmatch(lines[a].strip())
                and _CLOSE_GM.fullmatch(lines[b].strip())
                and any(a < d < b for d in drop)):
            out |= {a, b}
    return out


def split(vault: Path, notes: list[str] | str = "all",
          hold: bool = False) -> vw.Batch:
    """The map notes the plates make and the embeds taken out, to apply.
    `hold`: an embed whose taking out needs its map on the publish list
    waits (with every other of its note's) in `batch.held`, for
    `take_out_held` once the list has taken the map."""
    batch = vw.Batch(vault)
    wanted = None if notes == "all" else [batch.resolve(n) for n in notes]
    published = _published_notes(vault)
    plates = find_plates(vault, wanted, published)
    if published is None and plates:
        batch.row("WARNING", "", "", UNKNOWN_SITE)
    all_notes = vault_notes(vault)
    by_rel = {n.rel: n for n in all_notes}
    taken = {vw.nfc(n.stem).casefold() for n in all_notes}
    folder = documents_folder(all_notes)

    # One Document per picture, whichever notes embed it.
    by_image: dict[str, list[Plate]] = {}
    for p in plates:
        by_image.setdefault(p.image_rel, []).append(p)

    # the place is read from every note embedding the picture, not only
    # the notes asked about: a picture two places hold has no one place
    everywhere = plates if wanted is None else find_plates(vault, None,
                                                           published)

    def place_of(image: str) -> str:
        sources = sorted({p.note_rel for p in everywhere
                          if p.image_rel == image})
        if len(sources) > 1:
            batch.row("WARNING", image, "", "embedded in " + ", ".join(
                sources) + ": filed with a blank map_of; set it by hand")
            return ""
        note = by_rel[sources[0]]
        if vl.entity_type(note.fm) != "location":
            batch.row("WARNING", image, "", f"found in {note.rel}, not a "
                      f"Location: filed with a blank map_of; set it by hand")
            return ""
        return link_for(note, all_notes)

    keeper = {i: any(p.keeper for p in ps) for i, ps in by_image.items()}
    players = [i for i in by_image if not keeper[i]]
    gms = [i for i in by_image if keeper[i]]

    def key(i: str) -> str:
        return base_stem(Path(i).stem)
    pairs: list[tuple[str | None, str | None]] = []
    used: set[str] = set()
    for g in gms:
        match = [p for p in players if key(p) == key(g)]
        rivals = [o for o in gms if key(o) == key(g)]
        if len(match) == 1 and len(rivals) == 1 and match[0] not in used:
            used.add(match[0])
            pairs.append((match[0], g))
        else:
            pairs.append((None, g))
    pairs += [(p, None) for p in players if p not in used]

    removable: dict[str, list[Plate]] = {}
    needs_list: dict[int, str] = {}   # id(plate) -> the map it waits for
    publish: list[str] = []
    asked: list[set[str] | None] = []

    def site_shows() -> set[str] | None:
        if not asked:
            asked.append(_site_shows(vault))
        return asked[0]

    def shown(image: str) -> bool:
        seen = site_shows()
        return seen is not None and vw.nfc(image) in seen

    def unseen(image: str) -> bool:
        seen = site_shows()
        return seen is not None and vw.nfc(image) not in seen

    hides = _hides_drafts(vault) if plates else False
    for player, gm in sorted(pairs, key=lambda t: t[0] or t[1] or ""):
        first = player or gm
        assert first is not None
        src = by_image[first][0]
        src_note = by_rel[src.note_rel]
        name = _name(Path(first).stem, taken, src.alt,
                     str(src_note.fm.get("name") or Path(src.note_rel).stem))
        links = {i: place_of(i) for i in (player, gm) if i}
        places = set(links.values())
        map_of = places.pop() if len(places) == 1 else ""
        if len(links) == 2 and not map_of and all(links.values()):
            batch.row("WARNING", first, "", "its GM and players' pictures "
                      "are in different places: blank map_of")
        # A players' map publishes only when the built player site already
        # shows that very picture (`leaks pictures`); any other one is
        # `publish: false` until the GM opens it up (fail closed).
        public = bool(player) and shown(player or "")
        player_rel = f"{folder}{name}.md"
        for i, link in links.items():
            if not (link and link == map_of):
                continue
            # The embed goes only when no player page loses the picture: its
            # map publishes now, or the player site does not show it at all.
            if (i == player and public and not hides) or unseen(i):
                for p in by_image[i]:
                    removable.setdefault(p.note_rel, []).append(p)
                    if i == player and not unseen(i):
                        needs_list[id(p)] = player_rel
            else:
                for p in by_image[i]:
                    batch.row("WARNING", p.note_rel, f"line {p.lineno}",
                              f"{p.embed_text} left in place: {LEFT_IN}")
        of = map_of or '""'
        if player:
            rel = player_rel
            fields = [("name", vl.yaml_scalar(name)), ("type", "document"),
                      ("canon_status", "DRAFT")]
            if public:
                publish.append(rel)
            else:
                fields.append(("publish", "false"))
            fields += [("doc_type", "map"), ("map_of", of),
                       ("portrait", vl.yaml_scalar(player))]
            batch.create(rel, note_text(fields))
            batch.row("WOULD-CREATE", rel, "", f"map note ({player})" + (
                "" if public else "; publish: false, as the players' site "
                "does not show this picture yet: the GM opens it up"))
        if gm:
            fields = [("name", vl.yaml_scalar(f"{name} (GM)")),
                      ("type", "document"), ("canon_status", "DRAFT"),
                      ("doc_type", "map")]
            if player:
                fields.append(("player_version",
                               vl.yaml_scalar(f"[[{name}]]")))
            fields += [("keeper_overlay", "false"), ("map_of", of),
                       ("portrait", vl.yaml_scalar(gm))]
            rel = f"{folder}{name} (GM).md"
            batch.create(rel, note_text(fields))
            batch.row("WOULD-CREATE", rel, "", f"GM map note ({gm})")

    if not _plan_publish(vault, batch, publish, hides):
        # the publish list could not be read: an embed whose map would
        # need it stays, as the next build may not list the map
        for note_rel, ps in list(removable.items()):
            for p in ps:
                if id(p) in needs_list:
                    batch.row("WARNING", p.note_rel, f"line {p.lineno}",
                              f"{p.embed_text} left in place: "
                              f"{needs_list[id(p)]} may not publish")
            kept = [p for p in ps if id(p) not in needs_list]
            if kept:
                removable[note_rel] = kept
            else:
                del removable[note_rel]
    _already_filed_embeds(vault, all_notes, removable, wanted, published,
                          unseen, batch)

    listed = set(getattr(batch, "publish", []))
    held: dict[str, list[tuple[Plate, str | None]]] = {}
    if hold:
        for note_rel, ps in list(removable.items()):
            waits = [(p, needs_list.get(id(p))) for p in ps]
            if any(w in listed for _p, w in waits):
                held[note_rel] = [(p, w if w in listed else None)
                                  for p, w in waits]
                del removable[note_rel]
    batch.held = held                                   # type: ignore[attr-defined]
    _take_out(batch, removable)
    return batch


def take_out_held(vault: Path, batch: vw.Batch, listed: set[str]) -> None:
    """The held embeds out, now the publish list has taken `listed`: one
    whose map it did not take stays, with a WARNING."""
    later = vw.Batch(vault)
    removable: dict[str, list[Plate]] = {}
    for note_rel, waits in getattr(batch, "held", {}).items():
        for p, w in waits:
            if w is None or w in listed:
                removable.setdefault(note_rel, []).append(p)
            else:
                later.row("WARNING", note_rel, f"line {p.lineno}",
                          f"{p.embed_text} left in place: {w} is not on "
                          f"the publish list")
    _take_out(later, removable)
    vw.apply(later)
    batch.rows += later.rows


def _take_out(batch: vw.Batch, removable: dict[str, list[Plate]]) -> None:
    for note_rel, ps in sorted(removable.items()):
        text = batch.read(note_rel)
        lines = text.splitlines(keepends=True)
        drop = set()
        for p in ps:
            if p.whole_line and lines[p.lineno - 1].strip() == p.embed_text:
                drop.add(p.lineno - 1)
                batch.row("WOULD-REMOVE", note_rel, f"line {p.lineno}",
                          p.embed_text)
            else:
                batch.row("WARNING", note_rel, f"line {p.lineno}",
                          f"{p.embed_text} shares its line with other "
                          f"text: left in place")
        drop |= _empty_fences(lines, drop)
        if drop:
            batch.put(note_rel, "".join(
                ln for i, ln in enumerate(lines) if i not in drop))


HIDE_DRAFTS = "player_site.hide.drafts"
LEFT_IN = ("the players' site may show this picture here and its map note "
           "does not publish (yet)")


def _site_shows(vault: Path) -> set[str] | None:
    """The pictures the built player site shows, by vault path, as its
    publish tool reads them (`leaks pictures`: story pictures and every
    other route included); None when it cannot answer (no built site, an
    older tool), and then no players' map publishes."""
    from vault_check import ask_publish_tool
    answer = ask_publish_tool(vault, ["leaks", "pictures"])
    data = answer.data
    if answer.why or not isinstance(data, dict) or not isinstance(
            data.get("shown"), list):
        return None
    return {vw.nfc(str(x)) for x in data["shown"]}


def _hides_drafts(vault: Path) -> bool:
    try:
        return vl.settings(vault).get(HIDE_DRAFTS) is True
    except vl.SettingsUnavailable:
        return False


def _plan_publish(vault: Path, batch: vw.Batch, rels: list[str],
                  hides: bool) -> bool:
    """A players' map whose picture the site already shows must publish
    too: it goes on the publish list (when the vault keeps one), and a
    WARNING says so when the site hides drafts, as the new note is one.
    False when the publish list could not be read (not the same as a
    vault with no list): then nothing is put on it."""
    batch.publish = []                                  # type: ignore[attr-defined]
    if not rels:
        return True
    from vault_check import publish_list_sets
    listed, answer = publish_list_sets(vault)
    if listed is None and answer is not None and answer.why:
        for rel in rels:
            batch.row("WARNING", rel, "", "the publish list could not be "
                      f"read ({answer.why}): add it by hand")
        return False
    if listed is not None:
        for rel in rels:
            batch.publish.append(rel)                   # type: ignore[attr-defined]
            batch.row("WOULD-PUBLISH", rel, "", "the players already see its "
                      "picture: put on the publish list")
    if hides:
        for rel in rels:
            batch.row("WARNING", rel, "", f"the players already see its "
                      f"picture, but {HIDE_DRAFTS} is on and the note is a "
                      f"DRAFT: set its canon_status so the site shows it")
    return True


def _already_filed_embeds(vault: Path, all_notes: list[Any],
                          removable: dict[str, list[Plate]],
                          wanted: list[str] | None,
                          published: set[str] | None,
                          unseen: Any, batch: vw.Batch) -> None:
    """A picture that is already a map's picture, embedded in the Location
    that map's `map_of` names (of the NOTEs asked about, when given): the
    place page shows it in its Maps section, so the embed goes, as for a
    plate filed now, when that map publishes or the player site does not
    show the picture at all."""
    pics = vault_pictures(vault)
    place_of: dict[str, set[str]] = {}
    public: set[tuple[str, str]] = set()   # (picture, place) a publishing map shows
    for n in all_notes:
        if not is_map(n) or not n.fm.get("portrait"):
            continue
        rel = resolve_picture(picture_target(str(n.fm["portrait"])), n.rel,
                       pics, vault)
        target = str(n.fm.get("map_of") or "")
        m = re.search(r"\[\[([^\]|#]+)", target)
        if rel is None or not m:
            continue
        hits = resolve_note_link(m.group(1).strip(), all_notes)
        if len(hits) > 1:
            batch.row("WARNING", n.rel, "", f"map_of {m.group(0)}]] opens "
                      f"{len(hits)} notes: its embeds are left in place")
            continue
        for hit in hits:
            place_of.setdefault(rel, set()).add(hit.rel)
            if published is not None and vw.nfc(n.rel) in published:
                public.add((rel, hit.rel))
    if not place_of:
        return
    for note in all_notes:
        if is_map(note) or vl.entity_type(note.fm) != "location" or (
                wanted is not None and note.rel not in wanted):
            continue
        fence: str | None = None
        items = vl.ListState()
        for lineno, line in vl.iter_body_lines(note.text):
            fence, is_fence = vl.fence_step(line, fence, items=items)
            if fence is not None or is_fence:
                continue
            # both embed kinds, as find_plates reads them
            found = [(m2.group(0), m2.group(1))
                     for m2 in EMBED_RE.finditer(line)]
            found += [(m2.group(0), m2.group(2).strip().strip("<>"))
                      for m2 in MD_EMBED_RE.finditer(line)
                      if "://" not in m2.group(2)]
            for embed, target in found:
                rel = resolve_picture(target, note.rel, pics, vault)
                if rel is None or note.rel not in place_of.get(rel, ()):
                    continue
                if (rel, note.rel) in public or unseen(rel):
                    removable.setdefault(note.rel, []).append(Plate(
                        note.rel, embed, rel, False, [], lineno,
                        line.strip() == embed))
                else:
                    batch.row("WARNING", note.rel, f"line {lineno}",
                              f"{embed} left in place: {LEFT_IN}")


def _publish_now(vault: Path, batch: vw.Batch) -> set[str]:
    """Put the players' maps planned for it on the publish list; the ones
    it took."""
    from vault_check import ask_publish_tool
    took: set[str] = set()
    for rel in getattr(batch, "publish", []):
        answer = ask_publish_tool(vault, ["manifest", "apply", "--publish",
                                          rel], site_optional=True)
        if answer.data is None or answer.why:
            # never PUBLISHED for a note the list did not take
            batch.rows = [r for r in batch.rows if not r.startswith(
                f"WOULD-PUBLISH\t{rel}\t")]
            batch.row("WARNING", rel, "", "could not be put on the publish "
                      f"list ({answer.why or 'no answer'}): add it by hand")
        else:
            took.add(rel)
    return took


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="gma map-split",
                                 description=__doc__.split("\n\n")[0])
    ap.add_argument("vault", type=Path, help="the vault folder")
    ap.add_argument("notes", nargs="*", metavar="NOTE",
                    help="only these notes, by vault path (default: all)")
    ap.add_argument("--write", action="store_true",
                    help="write the map notes and take the embeds out "
                         "(default: preview)")
    ap.epilog = 'Example: gma map-split "<vault>" --write'
    return ap


def main(argv: list[str] | None = None) -> int:
    vl.utf8_output()
    args = build_parser().parse_args(argv)
    if not args.vault.is_dir():
        print(f"error: not a directory: {args.vault}", file=sys.stderr)
        return 2
    written, listed = False, None
    try:
        batch = split(args.vault, args.notes or "all", hold=args.write)
        if args.write:
            # the map notes first, then the list, then the embeds that
            # needed the list (a failed list call keeps them)
            vw.apply(batch)
            written = True
            listed = _publish_now(args.vault, batch)
            take_out_held(args.vault, batch, listed)
    except (vw.WriteError, OSError) as e:
        if written:
            out = re.sub(r"(?m)^WOULD-REMOVE\t.*\n", "", vw.emit(batch, True))
            out = re.sub(r"(?m)^WOULD-PUBLISH\t" if listed is not None
                         else r"(?m)^WOULD-PUBLISH\t.*\n",
                         "PUBLISHED\t" if listed is not None else "", out)
            sys.stdout.write(out)
            print(f"ERROR\t{e}")
            print("# the map notes above were written; taking the embeds "
                  "out failed: run map-split again")
            return 2
        print(f"ERROR\t{e}")
        print("# nothing written")
        return 2
    out = vw.emit(batch, args.write)
    if args.write:
        out = re.sub(r"(?m)^WOULD-REMOVE\t", "REMOVED\t", out)
        out = re.sub(r"(?m)^WOULD-PUBLISH\t", "PUBLISHED\t", out)
    sys.stdout.write(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
