#!/usr/bin/env python3
"""Read every creature's spellcasting entry from the official SRD 5.2.1.

A dev script. The community transcription garbles spellcasting: it drops the
`(level 3 version)` and `(Beast or Humanoid form only, ...)` notes, writes
`1/Day Each` for `1/Day`, and turns a one-spell sentence ("The imp casts
Invisibility on itself ...") into a bogus `At Will:` list. This runs
`pdftotext -layout` on the WotC SRD 5.2.1 PDF (CC-BY 4.0; the PDF is not part
of this repo), reads its two columns in order, and writes
`scripts/srd521-spellcasting.json`: creature -> {entry name: text}, for every
entry of the transcription that casts a spell and whose words differ from the
PDF's. `srd-monster-enricher.py` uses that text in place of the
transcription's. Run it when the SRD changes:

    python3 scripts/srd521_spellcasting.py SRD_CC_v5.2.1.pdf \
        <srd>/src/12_MonstersA-Z.md <srd>/src/13_Animals.md

The text is set in the transcription's style: a list's labels in bold
(`**At Will:**`), its items joined by `; `, and the spell names the
transcription italicises in italics. It fails on an entry it cannot find.
"""

import argparse
import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "srd521-spellcasting.json"
SIZE_RE = re.compile(r"^(?:Tiny|Small|Medium|Large|Huge|Gargantuan)"
                     r"(?: or \w+)? [A-Z].*, ")
SECTION_RE = re.compile(r"^(?:Traits|Actions|Bonus Actions|Reactions|"
                        r"Legendary Actions)$")
ENTRY_RE = re.compile(r"^[A-Z][^.:]{0,70}\. ")
TITLE_RE = re.compile(r"^[A-Z][a-z]+(?: [A-Z][a-z']+)*$")
LIST_RE = re.compile(r"^(At Will|\d/Day(?: Each)?):\s*")
FOOTER_RE = re.compile(r"^(?:\d+\s+)?System Reference Document 5\.2\.1(?:\s+\d+)?$")
# Where the right-hand column starts in `pdftotext -layout` output.
RIGHT_COLUMN = 58


def enricher():
    spec = importlib.util.spec_from_file_location(
        "srd_monster_enricher", HERE / "srd-monster-enricher.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def reading_lines(pdf):
    """The PDF's lines in reading order: each page's left column, then its
    right; page numbers and running footers dropped, words broken at a line
    end joined."""
    layout = subprocess.run(["pdftotext", "-layout", str(pdf), "-"],
                            check=True, capture_output=True, text=True).stdout
    out = []
    for page in layout.split("\f"):
        left, right = [], []
        for line in page.splitlines():
            line = line.replace("\t", "    ")
            cut = next((m.start(1) for m in
                        re.finditer(r"(?:^|\s{2,})(\S)", line)
                        if m.start(1) >= RIGHT_COLUMN), len(line))
            for side, part in ((left, line[:cut]), (right, line[cut:])):
                part = part.strip()
                if part and not FOOTER_RE.match(part) and not part.isdigit():
                    side.append(part)
        out += left + right
    text = "\n".join(out)
    for a, b in (("’", "'"), ("−", "-"), ("–", "-"),
                 ("—", "-"), ("“", '"'), ("”", '"')):
        text = text.replace(a, b)
    text = re.sub(r"(?<=[a-z])-\n(?=[a-z])", "", text)
    return text.split("\n")


def find_entry(lines, names, creature, entry, spells):
    """The PDF lines of `creature`'s entry `entry`. A spell list ends once
    every spell the transcription lists for the entry has been read and its
    last item is whole: a list item can wrap anywhere, even mid-name."""
    start = next((i for i, ln in enumerate(lines) if ln == creature and any(
        SIZE_RE.match(x) for x in lines[i + 1:i + 4])), None)
    if start is None:
        raise SystemExit(f"{creature}: not found in the PDF")
    for j in range(start + 1, len(lines)):
        if j > start + 3 and lines[j] in names and any(
                SIZE_RE.match(x) for x in lines[j + 1:j + 4]):
            break
        if lines[j].startswith(entry + ". "):
            span = 1
        elif ((entry.startswith(lines[j]) or lines[j] == entry + ".")
              and lines[j - 1].endswith((".", ")", ":"))
              and " ".join(lines[j:j + 2]).startswith(entry + ". ")):
            span = 2  # the name runs onto the next line
        else:
            continue
        out = [" ".join(lines[j:j + span])]
        in_list, row = False, ""
        for ln in lines[j + span:]:
            if SECTION_RE.match(ln) or ln in names:
                break
            last = out[-1]
            if LIST_RE.match(ln):
                in_list, row = True, ln
                out.append(ln)
                continue
            if in_list:
                said = re.sub(r"\s+", " ", " ".join(out))
                whole = (not last.endswith((",", "(", "-"))
                         and row.count("(") == row.count(")"))
                if whole and all(sp in said for sp in spells):
                    break
                row += " " + ln
            elif last.endswith((".", ")")) and (ENTRY_RE.match(ln)
                                                 or TITLE_RE.match(ln)):
                break  # the next entry, or a page's group heading
            out.append(ln)
        return out
    raise SystemExit(f"{creature}: no entry {entry!r} in the PDF")


def split_top(text):
    parts, depth, start = [], 0, 0
    for i, ch in enumerate(text):
        depth += ch == "("
        depth -= ch == ")"
        if depth == 0 and text.startswith(", ", i):
            parts.append(text[start:i])
            start = i + 2
    parts.append(text[start:])
    return [p.strip() for p in parts if p.strip()]


def styled(lines, entry, spells):
    """One entry's PDF lines in the transcription's style."""
    prose, items = [], []
    for ln in lines:
        m = LIST_RE.match(ln)
        if m:
            items.append([m.group(1), ln[m.end():]])
        elif items:
            items[-1][1] += ("" if items[-1][1].endswith("-") else " ") + ln
        else:
            prose.append(ln)
    text = re.sub(r"\s+", " ", " ".join(prose)).strip()
    text = text[len(entry) + 2:]
    for spell in sorted(spells, key=len, reverse=True):
        text = re.sub(rf"(?<![*\w]){re.escape(spell)}(?![*\w])",
                      f"*{spell}*", text)
    out = []
    for label, body in items:
        body = re.sub(r"\s+", " ", body).strip()
        names = []
        for item in split_top(body):
            name, sep, note = item.partition(" (")
            names.append(f"*{name}*" + (f" ({note}" if sep else ""))
        out.append(f"**{label}:** " + ", ".join(names))
    return text + (" " + "; ".join(out) if out else "")


def casts(name, text):
    return "Spellcasting" in name or re.search(r"\bcasts?\b", text) is not None


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("pdf", type=Path, help="SRD_CC_v5.2.1.pdf")
    ap.add_argument("monsters", type=Path, help="the SRD 12_MonstersA-Z.md")
    ap.add_argument("animals", type=Path, help="the SRD 13_Animals.md")
    ap.add_argument("--out", type=Path, default=OUT)
    args = ap.parse_args()
    mod = enricher()
    creatures = mod.parse_creatures(args.monsters.read_text(encoding="utf-8"))
    creatures += mod.parse_creatures(args.animals.read_text(encoding="utf-8"))
    names = {c["name"] for c in creatures}
    lines = reading_lines(args.pdf)
    found = {}
    for c in creatures:
        for _title, key in mod.SECTIONS:
            for entry, text in c[key]:
                if not casts(entry, text):
                    continue
                spells = set(re.findall(r"\*([A-Z][^*]+?)\*", text))
                spells = {sp for sp in spells if not sp.endswith(":")}
                pdf = styled(find_entry(lines, names, c["name"], entry,
                                        spells), entry, spells)
                if mod.norm(pdf) != mod.norm(text):
                    found.setdefault(c["name"], {})[entry] = pdf
    args.out.write_text(json.dumps(found, indent=1, sort_keys=True,
                                   ensure_ascii=False) + "\n", "utf-8")
    print(f"{sum(len(v) for v in found.values())} spellcasting entries of "
          f"{len(found)} creatures differ from the transcription",
          file=sys.stderr)


if __name__ == "__main__":
    main()
