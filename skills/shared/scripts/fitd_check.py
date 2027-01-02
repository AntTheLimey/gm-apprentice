#!/usr/bin/env python3
"""Blades in the Dark rules checks for scoundrel and crew notes.

Read-only companion to vault_check.py. Verifies a note's own numbers and
choices against the rules (action ratings, stress and trauma tracks, load,
stash and coin, a crew's rep, heat and claims, and that every Special
Ability exists) and reports what does not fit. The rules data is the
publish tool's own (tools/publish/lib/templates/fitd/data/*.json), read
here and never copied. Findings are advice for the GM: a house rule can
move any of these on purpose. Stdlib only. Book pages are the Blades in
the Dark core rulebook.

Usage:
  fitd_check.py NOTE_OR_VAULT [ratings|stress|load|stash|abilities|crew|claims|all]

NOTE_OR_VAULT is one scoundrel or crew note, or a vault folder (every
Blades note in it is checked). A scoundrel is read with its crew's note,
found in the same vault, because the crew's upgrades and Mastery change
what a scoundrel may have.

Output: labelled sections, `# count: N` headers, one finding per line
as `LEVEL<TAB>locus<TAB>message`.

Levels: ERROR (a figure the sheet cannot hold), WARNING (outside a limit
the GM should look at), INFO (context, e.g. creation limits).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import install_layout  # noqa: E402
from vaultlib import body_of, extract_frontmatter, is_crew, sections  # noqa: E402

TOOL = install_layout.LAYOUT.publish_tool
DATA_DIR = TOOL.parent.parent / "lib" / "templates" / "fitd" / "data" if TOOL else None
LOADS = (("light", 3), ("normal", 5), ("heavy", 6))
VETERAN = "Veteran"


def load_data() -> dict[str, Any]:
    if DATA_DIR is None:
        raise OSError("the publish tool is not installed beside these scripts")
    return {name: json.loads((DATA_DIR / f"{name}.json").read_text(encoding="utf-8"))
            for name in ("playbooks", "crews", "common")}


def lower(s: str) -> str:
    return re.sub(r"\s+", " ", str(s)).strip().lower()


def by_name(entries: dict[str, Any], name: str) -> dict[str, Any] | None:
    for entry in entries.values():
        if lower(entry["name"]) == lower(name):
            return entry
    return None


def unlink(s: str) -> str:
    m = re.match(r"^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$", s.strip())
    return (m.group(2) or m.group(1)).strip() if m else s.strip()


def strip_md(s: str) -> str:
    return re.sub(r"[*_`]", "", s).strip()


class Note:
    """A note's frontmatter, its `##` sections by name and its labelled
    `**Label:** value` lines."""

    def __init__(self, path: Path, text: str):
        self.path = path
        self.fm = extract_frontmatter(text) or {}
        self.body = body_of(text)
        self.secs: dict[str, str] = {}
        for _line, _level, title, body in sections(self.body):
            self.secs.setdefault(lower(title), body)
        self.title = path.stem

    def section(self, title: str) -> str:
        return self.secs.get(lower(title), "")

    def label(self, name: str, within: str = "stat sheet") -> str:
        m = re.search(rf"^\*\*{re.escape(name)}:?\*\*:?[ \t]*(.*)$", self.section(within), re.I | re.M)
        return m.group(1).strip() if m else ""

    def rows(self, body: str) -> list[list[str]]:
        out: list[list[str]] = []
        for line in body.splitlines():
            line = line.strip()
            if not (line.startswith("|") and line.endswith("|")):
                continue
            cells = [c.strip() for c in line.strip("|").split("|")]
            if all(re.fullmatch(r":?-{2,}:?", c) for c in cells if c):
                continue
            out.append(cells)
        return out

    def attributes(self, body: str) -> dict[str, str]:
        """`| Label | Value |` rows as {label: value}, first of each."""
        out: dict[str, str] = {}
        for cells in self.rows(body):
            if len(cells) >= 2:
                out.setdefault(lower(strip_md(cells[0])), cells[1])
        return out

    def ability_lines(self) -> list[tuple[str, str | None]]:
        """(name, Veteran source or None) for each ability line, one per circle."""
        out: list[tuple[str, str | None]] = []
        for line in self.section("special abilities").splitlines():
            # `**Name:** text`, `**Name**: text` (the colon either side, as the sheet reads it) or a Veteran pick
            m = re.match(r"^\s*\*\*\s*([^*:]+?)\s*(?::\s*\*\*|\*\*\s*(?:\(\s*Veteran\s*,\s*([^)]+?)\s*\))?\s*:)",
                         line, re.I)
            if m:
                out.append((m.group(1), m.group(2)))
        return out


def read_int(s: str) -> int | None:
    m = re.match(r"^\s*(-?\d+)", s)
    return int(m.group(1)) if m else None


def a_track(s: str) -> tuple[int | None, int | None]:
    """`4 / 9` as (4, 9); a bare `4` as (4, None); anything else (None, None)."""
    m = re.match(r"^\s*(\d+)\s*(?:/\s*(\d+))?\s*$", s)
    return (int(m.group(1)), int(m.group(2)) if m.group(2) else None) if m else (None, None)


# --- the crew's effects on a scoundrel ------------------------------------------------------------

def upgrade_counts(crew: Note) -> dict[str, tuple[int | None, int | None]]:
    """Each `- Name` or `- Name (n of m)` line of Crew Upgrades as lower name -> (n, m)."""
    out: dict[str, tuple[int | None, int | None]] = {}
    for line in crew.section("crew upgrades").splitlines():
        m = re.match(r"^\s*[-*]\s+(.+?)\s*(?:\(\s*(\d+)\s+of\s+(\d+)\s*\))?\s*$", line)
        if m:
            out[lower(strip_md(m.group(1)))] = (int(m.group(2)) if m.group(2) else None,
                                                 int(m.group(3)) if m.group(3) else None)
    return out


def full(counts: dict[str, tuple[int | None, int | None]], name: str, boxes: int) -> bool:
    got = counts.get(lower(name))
    if got is None:
        return False
    return got[0] is None or got[0] >= boxes


def crew_type(data: dict[str, Any], crew: Note) -> dict[str, Any] | None:
    return by_name(data["crews"], strip_md(crew.label("Crew Type")))


def crew_effects(data: dict[str, Any], crew: Note | None) -> dict[str, Any]:
    """What the crew's note changes on a scoundrel: Mastery and the
    pcStressBoxes / pcTraumaBoxes upgrades, once every box of one is filled."""
    fx: dict[str, Any] = {"mastery": False, "stress": 0, "trauma": 0, "dots": set()}
    if crew is None:
        return fx
    T = crew_type(data, crew)
    if T is None:
        return fx
    counts = upgrade_counts(crew)
    mastery = data["common"].get("mastery", {})
    if mastery.get("effects", {}).get("fourthDot") and full(counts, "Mastery", mastery.get("boxes", 4)):
        fx["mastery"] = True
    for u in T["upgrades"]:
        e = u.get("effects")
        if e and full(counts, u["name"], u["boxes"]):
            fx["stress"] += e.get("pcStressBoxes", 0)
            fx["trauma"] += e.get("pcTraumaBoxes", 0)
    have = {lower(n) for n, _src in crew.ability_lines()}
    sources = [(n, src) for n, src in crew.ability_lines()]
    for a in T["abilities"]:
        if lower(a["name"]) in have:
            fx["dots"] |= dots_allowed(a)
    for n, src in sources:
        other = by_name(data["crews"], src) if src else None
        a2 = next((x for x in other["abilities"] if lower(x["name"]) == lower(n)), None) if other else None
        if a2:
            fx["dots"] |= dots_allowed(a2)
    return fx


def dots_allowed(ability: dict[str, Any]) -> set[str]:
    """The actions a crew ability lets a scoundrel start at 3 (its `creationDotCap` effect)."""
    fx = ability.get("effects", {})
    return {lower(x) for x in fx.get("dotActions", [])} if fx.get("creationDotCap") == 3 else set()


# --- the scoundrel's own picks --------------------------------------------------------------------

def own_abilities(data: dict[str, Any], note: Note, P: dict[str, Any] | None) -> list[dict[str, Any]]:
    """The ability entries the scoundrel holds (own list and Veteran picks that resolve)."""
    held: list[dict[str, Any]] = []
    for name, src in note.ability_lines():
        pool = by_name(data["playbooks"], src) if src else P
        a = next((x for x in pool["abilities"] if lower(x["name"]) == lower(name)), None) if pool else None
        if a and a["name"] != VETERAN:
            held.append(a)
    return held


# --- findings -------------------------------------------------------------------------------------

Finding = tuple[str, str, str]


def check_ratings(note: Note, data: dict[str, Any], crew: Note | None, fx: dict[str, Any]) -> list[Finding]:
    out: list[Finding] = []
    actions = {lower(a): g for g, acts in data["common"]["actions"].items() for a in acts}
    ratings: dict[str, int] = {}
    for cells in note.rows(note.section("stat sheet")):
        k = lower(strip_md(cells[0]))
        if k in actions and len(cells) > 1 and (v := read_int(cells[1])) is not None:
            ratings.setdefault(k, v)
    for k, v in ratings.items():
        if v > 4:
            out.append(("ERROR", f"ratings/{k}", f"{k.title()} is {v}: an action rating tops out at 4 (Action Ratings, page 10)"))
        elif v < 0:
            out.append(("ERROR", f"ratings/{k}", f"{k.title()} is {v}: a rating cannot be negative"))
        elif v == 4 and not fx["mastery"]:
            out.append(("WARNING", f"ratings/{k}",
                        f"{k.title()} is 4 but the crew note lists no full Mastery: 3 is the cap until Mastery (Character Creation Summary, page 57)"))
    created, as_of = (str(note.fm.get(f, "")).strip() for f in ("createdSession", "asOfSession"))
    if created and created == as_of and ratings:
        total = sum(v for v in ratings.values() if v > 0)
        bonus = 1 if fx["dots"] else 0
        if total != 7 + bonus:
            out.append(("INFO", "ratings/creation",
                        f"at creation a scoundrel has 7 dots{' (8 with the crew ability that adds one)' if bonus else ''}; this sheet has {total} (Assign Four Action Dots, page 54)"))
        names = sorted(a["name"] for c in data["crews"].values() for a in c["abilities"]
                       if a.get("effects", {}).get("creationDotCap") == 3)
        capped = ", ".join(names[:-1]) + " and " + names[-1] if len(names) > 1 else "".join(names)
        for k, v in ratings.items():
            cap = 3 if k in fx["dots"] else 2
            if v > cap:
                out.append(("INFO", f"ratings/{k}",
                            f"{k.title()} is {v} at creation: none starts above {cap}"
                            + ("" if cap == 3 else f"; {capped} allow 3")
                            + " (Assign Four Action Dots, page 54)"))
    return out


def stress_trauma_limits(data: dict[str, Any], note: Note, P: dict[str, Any] | None,
                         fx: dict[str, Any]) -> tuple[int, int]:
    stress_max = 9 + fx["stress"] + sum(a.get("effects", {}).get("stressBoxes", 0) for a in own_abilities(data, note, P))
    return stress_max, 4 + fx["trauma"]


def check_stress(note: Note, data: dict[str, Any], P: dict[str, Any] | None, fx: dict[str, Any]) -> list[Finding]:
    out: list[Finding] = []
    rows = note.attributes(note.section("stat sheet"))
    stress_max, trauma_max = stress_trauma_limits(data, note, P, fx)
    now, _shown = a_track(rows.get("stress", ""))
    if now is not None and now > stress_max:
        out.append(("WARNING", "stress", f"stress {now} is over the track's {stress_max} boxes (9, plus crew upgrades and Survivor) (Stress, page 13)"))
    traumas = [t for t in re.split(r"[,;](?![^(]*\))", rows.get("trauma", "")) if t.strip() and t.strip() not in ("—", "–", "-")]
    if len(traumas) > trauma_max:
        out.append(("WARNING", "trauma", f"{len(traumas)} traumas are over the track's {trauma_max} (4, plus crew upgrades) (Trauma, page 13)"))
    elif len(traumas) == trauma_max:
        out.append(("WARNING", "trauma", f"{len(traumas)} traumas fills the track: this scoundrel retires or goes to prison (Trauma, page 13)"))
    return out


def check_load(note: Note, data: dict[str, Any], P: dict[str, Any] | None) -> list[Finding]:
    equip = note.section("equipment")
    line = note.label("Load", "equipment")
    chosen = [k for k, _n in LOADS if re.search(rf"\b{k}\b", line, re.I)]
    if len(chosen) != 1:
        return []                       # no load recorded (or the template's three-way line)
    limits = dict(LOADS)
    for a in own_abilities(data, note, P):
        limits.update(a.get("effects", {}).get("loadLimits", {}))
    cap = limits[chosen[0]]
    used = 0
    for cells in note.rows(equip):
        n = read_int(cells[1]) if len(cells) > 1 else None
        if n is not None and cells[0] and lower(cells[0]) != "item":
            used += n
    if used > cap:
        return [("WARNING", "load", f"{used} load of items is over {chosen[0].title()}'s {cap} (Loadout, page 57; Mule raises it to 5/7/8, page 62)")]
    return []


def check_stash(note: Note) -> list[Finding]:
    out: list[Finding] = []
    rows = note.attributes(note.section("stash & coin"))
    stash, _ = a_track(rows.get("stash", ""))
    coin, _ = a_track(rows.get("coin", ""))
    if stash is not None and stash > 40:
        out.append(("WARNING", "stash", f"stash {stash} is over the tracker's 40 (Stash & Retirement, page 43)"))
    if coin is not None and coin > 4:
        out.append(("INFO", "coin", f"{coin} coin on hand: more than 4 is impractical to carry, spend it or stash it (Coin, page 42)"))
    return out


def check_abilities(note: Note, data: dict[str, Any], P: dict[str, Any] | None, who: str,
                    pool_entries: dict[str, Any]) -> list[Finding]:
    """Every ability line is on the playbook's (or crew type's) list, or is a Veteran pick
    from another that has it; Veteran picks do not outnumber the Veteran circles taken."""
    out: list[Finding] = []
    if P is None:
        return [("INFO", "abilities", f"{who} is not one this build knows: its abilities were not checked")]
    taken: dict[str, int] = {}
    picks = 0
    for name, src in note.ability_lines():
        if src:
            picks += 1
            other = by_name(pool_entries, src)
            if other is None:
                out.append(("WARNING", f"abilities/{name}", f"Veteran pick {name} names {src}, which is not a {who.split()[0].lower()} in the rules data"))
            elif other["name"] == P["name"]:
                out.append(("WARNING", f"abilities/{name}", f"Veteran takes an ability from another {who.split()[0].lower()}; {name} is {P['name']}'s own"))
            elif not any(lower(a["name"]) == lower(name) and a["name"] != VETERAN for a in other["abilities"]):
                out.append(("WARNING", f"abilities/{name}", f"{src} has no ability called {name}"))
            continue
        a = next((x for x in P["abilities"] if lower(x["name"]) == lower(name)), None)
        if a is None:
            out.append(("WARNING", f"abilities/{name}",
                        f"{name} is not on the {P['name']} list; one taken through Veteran is written **{name}** (Veteran, <source>)"))
            continue
        taken[a["name"]] = taken.get(a["name"], 0) + 1
        if taken[a["name"]] > a["circles"]:
            out.append(("WARNING", f"abilities/{name}", f"{name} is listed {taken[a['name']]} times but has {a['circles']} circle(s)"))
    circles = taken.get(VETERAN, 0)
    if picks > circles:
        out.append(("WARNING", "abilities/Veteran",
                    f"{picks} Veteran pick(s) but {circles} Veteran circle(s) taken: each pick needs a Veteran circle"))
    return out


def check_crew(note: Note, data: dict[str, Any], T: dict[str, Any] | None) -> list[Finding]:
    out: list[Finding] = []
    rows = note.attributes(note.section("stat sheet"))
    heat, _ = a_track(rows.get("heat", ""))
    if heat is not None and heat > 9:
        out.append(("ERROR", "heat", f"heat {heat} is over the track's 9 (Heat, page 44)"))
    wanted, _ = a_track(rows.get("wanted level", rows.get("wanted", "")))
    if wanted is not None and wanted > 4:
        out.append(("ERROR", "wanted", f"wanted level {wanted} is over 4 (Wanted Level, page 44)"))
    if T is None:
        return out + [("INFO", "crew", "the crew type is not one this build knows: rep, coin and claims were not checked")]
    rep, _ = a_track(rows.get("rep", ""))
    turf = len(turf_claims(note, T)[0])
    if rep is not None and rep > 12 - turf:
        out.append(("WARNING", "rep", f"rep {rep} is over {12 - turf}: 12 less {turf} turf held (Development, page 44; Turf, page 45)"))
    coin, _ = a_track(rows.get("coin", ""))
    cap = coin_cap(T, note)
    if coin is not None and coin > cap:
        out.append(("WARNING", "coin", f"crew coin {coin} is over the lair's {cap}"
                    + ("" if cap > 4 else " (4 until a Vault; 8, then 16) (Coin, page 42)")))
    return out


def coin_cap(T: dict[str, Any], crew: Note) -> int:
    v = next((x for x in T["lair"] if x.get("effects", {}).get("coinCap")), None)
    if not v:
        return 4
    for line in crew.section("crew upgrades").splitlines():
        m = re.match(rf"^\s*[-*]\s+Lair\s*:\s*{re.escape(v['name'])}\s*(?:\(\s*(\d+)\s+of\s+\d+\s*\))?\s*$", line, re.I)
        if m:
            n = int(m.group(1)) if m.group(1) else v["boxes"]
            caps = v["effects"]["coinCap"]
            return caps[min(n, len(caps)) - 1] if n else 4
    return 4


def turf_claims(note: Note, T: dict[str, Any]) -> tuple[list[tuple[int, int]], list[Finding]]:
    """The turf squares the Claims table holds, and a finding for each row that names none."""
    squares = [(r, c) for r, row in enumerate(T["claims"]) for c, cl in enumerate(row) if cl["name"] == "Turf"]
    held: list[tuple[int, int]] = []
    bad: list[Finding] = []
    seen: set[tuple[int, int]] = set()
    for cells in note.rows(note.section("claims")):
        name = strip_md(unlink(cells[0])) if cells else ""
        if not name or lower(name) == "claim":
            continue
        at: tuple[int, int] | None = None
        m = re.fullmatch(r"turf\s+(\d+)", name, re.I)
        if m:
            n = int(m.group(1))
            at = squares[n - 1] if 1 <= n <= len(squares) else None
            if at is None:
                bad.append(("WARNING", f"claims/{name}", f"the {T['name']} map has {len(squares)} turf squares: there is no {name}"))
                continue
            held.append(at)
        elif lower(name) == "lair":
            continue
        else:
            hits = [(r, c) for r, row in enumerate(T["claims"]) for c, cl in enumerate(row)
                    if cl["name"] != "Turf" and not (r == 1 and c == 2) and lower(cl["name"]) == lower(name)]
            if len(hits) != 1:
                bad.append(("WARNING", f"claims/{name}", f"{name} is not a square on the {T['name']} claims map"))
                continue
            at = hits[0]
        if at in seen:
            bad.append(("WARNING", f"claims/{name}", f"{name} is the same square as another row of the table"))
        seen.add(at)
    return held, bad


def check_claims(note: Note, T: dict[str, Any] | None) -> list[Finding]:
    return turf_claims(note, T)[1] if T else []


# --- running --------------------------------------------------------------------------------------

PC_CHECKS = ("ratings", "stress", "load", "stash", "abilities")
CREW_CHECKS = ("crew", "claims", "abilities")
ALL_CHECKS = ("ratings", "stress", "load", "stash", "abilities", "crew", "claims")


def find_crew(path: Path, note: Note) -> Note | None:
    """The scoundrel's crew note in the same vault: the one its `Crew:` line names,
    else the vault's only crew."""
    root = next((p for p in path.resolve().parents if (p / "_meta").is_dir()), path.resolve().parent)
    crews = []
    for p in sorted(root.rglob("*.md")):
        if any(part.startswith(".") for part in p.relative_to(root).parts):
            continue
        try:
            n = Note(p, p.read_text(encoding="utf-8", errors="replace"))
        except OSError:
            continue
        if is_crew(n.fm):
            crews.append(n)
    # the link's target (its last path part, a `#` heading dropped) or the words, matched on the title or an alias;
    # else the vault's only crew, as the sheet does (live-data.js crewFor)
    raw = note.label("Crew").strip()
    m = re.match(r"^\[\[([^\]|#]+)", raw)
    named = (m.group(1).rsplit("/", 1)[-1] if m else unlink(raw)).strip()
    for n in crews:
        aliases = n.fm.get("aliases") or []
        names = {lower(n.title), *(lower(a) for a in (aliases if isinstance(aliases, list) else [aliases]) if isinstance(a, str))}
        if named and lower(named) in names:
            return n
    return crews[0] if len(crews) == 1 else None


def run_note(path: Path, wanted: str, data: dict[str, Any], heading: str) -> list[tuple[str, list[Finding]]] | None:
    note = Note(path, path.read_text(encoding="utf-8", errors="replace"))
    if note.fm.get("type") != "pc":
        return None
    out: list[tuple[str, list[Finding]]] = []
    names: tuple[str, ...]
    results: dict[str, list[Finding]]
    if is_crew(note.fm):
        T = crew_type(data, note)
        results = {"crew": check_crew(note, data, T), "claims": check_claims(note, T),
                   "abilities": check_abilities(note, data, T, "crew type", data["crews"])}
        names = CREW_CHECKS
    else:
        pb = strip_md(note.label("Playbook"))
        if not pb:
            return None
        P = by_name(data["playbooks"], pb)
        crew = find_crew(path, note)
        fx = crew_effects(data, crew)
        results = {"ratings": check_ratings(note, data, crew, fx), "stress": check_stress(note, data, P, fx),
                   "load": check_load(note, data, P), "stash": check_stash(note),
                   "abilities": check_abilities(note, data, P, "playbook", data["playbooks"])}
        names = PC_CHECKS
    for name in names:
        if wanted in (name, "all"):
            out.append((f"{heading}{name}", results[name]))
    return out


def emit(section: str, findings: list[Finding]) -> None:
    print(f"[{section}]")
    print(f"# count: {len(findings)}")
    for level, locus, message in findings:
        print(f"{level}\t{locus}\t{message}")


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("path", type=Path, help="a scoundrel or crew note, or a vault folder")
    ap.add_argument("command", nargs="?", default="all", choices=list(ALL_CHECKS) + ["all"],
                    help="the check to run (default: all)")
    ap.epilog = 'Example: gma fitd-check "<vault>" all'
    return ap


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if not args.path.exists():
        print(f"error: cannot read {args.path}", file=sys.stderr)
        return 2
    try:
        data = load_data()
    except (OSError, ValueError) as e:
        print(f"error: cannot read the Blades rules data: {e}", file=sys.stderr)
        return 2
    one = args.path.is_file()
    files = [args.path] if one else sorted(
        p for p in args.path.rglob("*.md")
        if not any(part.startswith((".", "_")) for part in p.relative_to(args.path).parts))
    checked = 0
    for p in files:
        try:
            ran = run_note(p, args.command, data, "" if one else f"{p.stem}: ")
        except OSError as e:
            print(f"error: cannot read {p}: {e}", file=sys.stderr)
            return 2
        if ran is None:
            continue
        checked += 1
        for section, findings in ran:
            emit(section, findings)
    if not checked:
        print("no Blades in the Dark scoundrel or crew notes found; nothing checked")
    return 0


if __name__ == "__main__":
    sys.exit(main())
