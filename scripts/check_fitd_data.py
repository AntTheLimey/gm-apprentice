#!/usr/bin/env python3
"""Check the shipped Blades playbook and crew data against two local sources.

The sources are private and licensed, so they live outside the repo and the
check skips whichever is absent (CI has neither):

  --book     the book text JSON (rulemaster cleaned BitD.json)
  --foundry  the Foundry Blades system's packs folder (JSON-lines .db files)

Compares names, text, circle and box counts and claims. Exits 1 on any
mismatch. Nothing from either source is ever written anywhere.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parent.parent
DEFAULT_DATA = REPO / "tools/publish/lib/templates/fitd/data"
DEFAULT_BOOK = Path.home() / "PROJECTS/rulemaster/cleaned/blades/BitD.json"
DEFAULT_FOUNDRY = (
    Path.home()
    / "Library/Application Support/FoundryVTT/Data/systems/blades-in-the-dark/packs"
)

# Foundry prefixes crew entries with the crew's initials: "(Sh) Steady".
CREW_PREFIX = {
    "a": "assassins", "b": "bravos", "c": "cult",
    "h": "hawkers", "sh": "shadows", "sm": "smugglers",
}
# Foundry's lair upgrades carry the long form of our short lair names.
LAIR_ALIAS = {
    "carriage": "carriage house", "boat": "boat house",
    "secure": "secure lair", "hidden": "hidden lair",
}
# Typos in the Foundry packs (ours follows the book, or plain sense), as
# (crew, claim): (the pack's wrong text, ours). Tolerated only while the pack
# still carries exactly that wrong text and ours is exactly the correction.
FOUNDRY_TYPOS = {
    ("assassins", "Fixer"): ("+2 coins for lower class targets", "+2 coin for lower-class targets"),
    ("hawkers", "Lookouts"): ("+1d to Survey or Hunt on your turn", "+1d to Survey or Hunt on your turf"),
    ("hawkers", "Cover Identities"): ("+!d engagement for deception and transport plans",
                                      "+1d engagement for deception and transport plans"),
    ("smugglers", "Ancient Gate"): ("Safe passage in Deathlands", "Safe passage in the Deathlands"),
}
# Foundry playbooks the data does not carry yet (#1114).
UNSUPPORTED_PLAYBOOKS = {"ghost", "hull", "vampire"}
BOOK_COVERAGE_MIN = 0.45  # the book text is two-column and loses some runs
BOOK_MIN_WORDS = 10       # shorter texts (Veteran, claim notes) are not checkable


def squash(s: str) -> str:
    """Whitespace, quotes, dashes and case folded away."""
    s = unicodedata.normalize("NFKC", s).replace("­", "")
    s = s.replace("’", "'").replace("‘", "'")
    s = s.replace("“", '"').replace("”", '"')
    s = s.replace("—", "-").replace("–", "-")
    return re.sub(r"\s+", " ", s).strip().lower()


def text_key(s: str) -> str:
    """Wording only: spacing, punctuation and case are not compared, because
    the two sources differ there (a dash with spaces, an Oxford comma)."""
    return re.sub(r"[^a-z0-9+]+", "", squash(s).replace("&", "and"))


def name_key(s: str) -> str:
    """Names across the two styles: 'Hawker Rigging' == "Hawker's rigging"."""
    s = re.sub(r"^\([A-Za-z]+\)\s*", "", s).replace("&", " and ")
    s = unicodedata.normalize("NFKC", s).lower().replace("'", "").replace("’", "")
    words = re.sub(r"[^a-z0-9]+", " ", s).split()
    return " ".join(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w
                    for w in words)


def prefix_of(name: str) -> str | None:
    m = re.match(r"^\(([A-Za-z]+)\)\s*", name)
    return m.group(1).lower() if m else None


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def load_db(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def compare_entries(label: str, ours: list[dict[str, Any]], theirs: dict[str, dict[str, Any]],
                    out: list[str], field: str = "text") -> None:
    """ours: our ability/upgrade dicts; theirs: name_key -> {text, count}."""
    seen = set()
    for a in ours:
        k = name_key(a["name"])
        seen.add(k)
        t = theirs.get(k)
        if t is None:
            out.append(f"{label}: '{a['name']}' is not in the source")
            continue
        if t.get("count") is not None and int(t["count"]) != int(a.get("circles", a.get("boxes", 0))):
            have = a.get("circles", a.get("boxes"))
            out.append(f"{label}: '{a['name']}' has {have} circles/boxes, source has {t['count']}")
        if t.get("text") is not None and text_key(t["text"]) != text_key(a.get(field, "")):
            out.append(f"{label}: '{a['name']}' text differs from the source")
    for k, t in theirs.items():
        if k not in seen:
            out.append(f"{label}: source has '{t['name']}', ours does not")


def foundry_entries(rows: list[dict[str, Any]], owner: str, by_prefix: bool) -> dict[str, dict[str, Any]]:
    got: dict[str, dict[str, Any]] = {}
    for r in rows:
        sysd = r.get("system", {})
        if by_prefix:
            p = prefix_of(r["name"])
            who = CREW_PREFIX.get(p or "") or squash(sysd.get("class", ""))
        else:
            who = squash(sysd.get("class", ""))
        if who != owner:
            continue
        got[name_key(r["name"])] = {
            "name": re.sub(r"^\([A-Za-z]+\)\s*", "", r["name"]),
            "text": sysd.get("description", ""), "count": sysd.get("price"),
        }
    return got


def check_foundry(data: dict[str, Any], packs: Path, out: list[str]) -> None:
    abilities = load_db(packs / "abilities.db")
    crew_abilities = load_db(packs / "crew_abilities.db")
    upgrades = load_db(packs / "crew_upgrades.db")
    crew_types = load_db(packs / "crew_types.db")

    # Every playbook and crew type the source has is in ours (a deleted one would skip every check below).
    for pid in sorted({squash(r.get("system", {}).get("class", "")) for r in abilities} - UNSUPPORTED_PLAYBOOKS - {""}):
        if pid not in data["playbooks"]:
            out.append(f"foundry playbooks: source has '{pid}', ours does not")
    for cid in sorted(squash(r["name"]) for r in crew_types):
        if cid not in data["crews"]:
            out.append(f"foundry crew types: source has '{cid}', ours does not")

    for pid, pb in data["playbooks"].items():
        theirs = foundry_entries(abilities, pid, by_prefix=False)
        compare_entries(f"foundry playbook {pid}", pb["abilities"], theirs, out)

    lair_rows = [r for r in upgrades if not r.get("system", {}).get("class")
                 and not prefix_of(r["name"]) and not re.match(r"^(Quality|Training|Cohort|Mastery)\b", r["name"])]
    for cid, crew in data["crews"].items():
        compare_entries(f"foundry crew {cid} abilities", crew["abilities"],
                        foundry_entries(crew_abilities, cid, by_prefix=True), out)

        # Class upgrades; lair rows and the shared Vehicle rows are checked below.
        mine = foundry_entries(upgrades, cid, by_prefix=True)
        for k in [k for k, v in mine.items() if re.match(r"^vehicle \d$", name_key(v["name"]))]:
            del mine[k]
        compare_entries(f"foundry crew {cid} upgrades", crew["upgrades"], mine, out, field="note")
        # Notes are our own short forms; only names and box counts compare.
        out[:] = [m for m in out if not (m.startswith(f"foundry crew {cid} upgrades") and "text differs" in m)]

        # Lair: our boxes == how many numbered rows the source lists for it.
        groups: dict[str, list[dict[str, Any]]] = {}
        for entry in crew["lair"]:
            groups.setdefault(name_key(entry["name"]), []).append(entry)
        # ... and every lair upgrade the source has is ours (Smugglers have their vehicles for Carriage and Boat).
        short = {v: k for k, v in LAIR_ALIAS.items()}
        need = {short.get(b, b) for b in (re.sub(r"\s*\d+$", "", name_key(r["name"])) for r in lair_rows)}
        if any(prefix_of(r["name"]) and CREW_PREFIX.get(prefix_of(r["name"]) or "") == cid
               and re.match(r"^vehicle \d$", name_key(r["name"])) for r in upgrades):
            need = (need - {"carriage", "boat"}) | {"vehicle"}
        for key in sorted(need - set(groups)):
            out.append(f"foundry crew {cid} lair: source has '{key}', ours does not")
        for key, entries in groups.items():
            long_key = LAIR_ALIAS.get(key, key)
            rows = [r for r in lair_rows if re.sub(r"\s*\d+$", "", name_key(r["name"])) == name_key(long_key)]
            if key == "vehicle":
                rows = [r for r in upgrades if prefix_of(r["name"]) and CREW_PREFIX.get(prefix_of(r["name"]) or "") == cid
                        and re.match(r"^vehicle \d$", name_key(r["name"]))]
                want, have = len(rows), len(entries)
                what = "vehicle entries"
            else:
                want, have = len(rows), entries[0]["boxes"]
                what = "boxes"
            if want != have:
                out.append(f"foundry crew {cid} lair '{entries[0]['name']}': ours has {have} {what}, source has {want}")

        # Claims, in the source's reading order.
        ct = next((r for r in crew_types if squash(r["name"]) == cid), None)
        if ct is None:
            out.append(f"foundry crew {cid}: no crew type in the source")
            continue
        turfs = ct["system"]["turfs"]
        flat = [cl for row in crew["claims"] for cl in row]
        if len(turfs) != len(flat):
            out.append(f"foundry crew {cid}: {len(flat)} claims, source has {len(turfs)}")
            continue
        for i, cl in enumerate(flat):
            t = turfs[str(i + 1)]
            tname = {"BITD.Turf": "Turf", "BITD.Lair": "Lair"}.get(t["name"], t["name"])
            if squash(tname) != squash(cl["name"]):
                out.append(f"foundry crew {cid} claim {i + 1}: '{cl['name']}' vs source '{tname}'")
            elif text_key(t.get("description", "")) != text_key(cl["benefit"]) and \
                    (t.get("description"), cl["benefit"]) != FOUNDRY_TYPOS.get((cid, cl["name"])):
                out.append(f"foundry crew {cid} claim '{cl['name']}': benefit differs from the source")

    mastery = next((r for r in upgrades if r["name"] == "Mastery"), None)
    if mastery is None:
        out.append("foundry Mastery: the source has no Mastery entry")
    elif int(mastery["system"]["price"]) != data["common"]["mastery"]["boxes"]:
        out.append("foundry Mastery: box count differs from the source")


def words(s: str) -> list[str]:
    s = unicodedata.normalize("NFKC", s).replace("­", "").replace("’", "'").replace("&", "and")
    return re.sub(r"[^a-z0-9+]+", " ", s.lower()).split()


def grams(w: list[str], n: int = 3) -> set[tuple[str, ...]]:
    return {tuple(w[i:i + n]) for i in range(len(w) - n + 1)}


def check_book(data: dict[str, Any], book: Path, out: list[str]) -> None:
    sections = load_json(book)["sections"]
    have = grams(words(" ".join(s.get("content", "") for s in sections)))
    owners: list[tuple[str, list[dict[str, Any]]]] = (
        [(f"book playbook {k}", v["abilities"]) for k, v in data["playbooks"].items()]
        + [(f"book crew {k}", v["abilities"]) for k, v in data["crews"].items()]
    )
    for label, abilities in owners:
        for a in abilities:
            w = words(a["text"])
            if len(w) < BOOK_MIN_WORDS:
                continue
            g = grams(w)
            cover = len(g & have) / len(g)
            if cover < BOOK_COVERAGE_MIN:
                out.append(f"{label}: '{a['name']}' text is only {cover:.0%} in the book")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", type=Path, default=DEFAULT_DATA)
    ap.add_argument("--book", type=Path, default=DEFAULT_BOOK)
    ap.add_argument("--foundry", type=Path, default=DEFAULT_FOUNDRY)
    args = ap.parse_args(argv)

    data = {n: load_json(args.data / f"{n}.json") for n in ("playbooks", "crews", "common")}
    problems: list[str] = []
    if args.book.is_file():
        check_book(data, args.book, problems)
        print(f"checked against the book text: {args.book}")
    else:
        print(f"skipped the book text (not found: {args.book})")
    if args.foundry.is_dir():
        check_foundry(data, args.foundry, problems)
        print(f"checked against the Foundry packs: {args.foundry}")
    else:
        print(f"skipped the Foundry packs (not found: {args.foundry})")
    for p in problems:
        print(f"MISMATCH {p}")
    print(f"{len(problems)} mismatch(es)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
