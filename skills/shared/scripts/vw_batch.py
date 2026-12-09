"""`vault-write batch`: many writes, one plan, one commit. Stdlib only.

    gma vault-write VAULT batch FILE [--write] [--skip N,M | --only N,M]

FILE (or `-` for stdin) holds blocks. A block starts with a line
`=== <command> <args>` and its body, the command's stdin, runs to the
next such line or the end. A body line that must start with `===` is
written `\\===`; the backslash is dropped. Blocks are numbered from 1.

Commands: every `vault-write` writer with its own arguments and stdin
(`wrapup-add`, `log`, `status`, `timeline`, `threads`, `story`, ...), and

    stamp FILE... <stamp-entities options>   no body (--set KEY=[...]
                                             and --add KEY=ITEM write lists)
    note-new PATH                            body: the whole new note
    section NOTE HEADING [--append|--replace] body: the section's text
    section NOTE --lead [--append|--replace]  body: the note's lead
    names [--wrapup WRAPUP]                  body: rows `export<TAB>vault`
    sheet PC-NOTE KEY=VALUE...               no body

A note's lead is the text above its first heading or gm-only/spoiler
block: a scene's Situation, Starts it and If-table (#738); below a
`# Title` line, below a gm-only block at the very top (#760), and on a
paused scene after its `## Paused` section, none of which is ever
written (#758). A lead with no `**Situation:**`-shaped line, while one
sits further down, is refused as misread. --replace
keeps a comment at its top (the template's prompt) and refuses one
further down; a table row or list item appended joins the table or
list it ends with.

`sheet` writes a PC's vitals (`hp=41 hit-dice=1/5`) or an award
(`xp=+300` D&D and PF2e, `cp=+2` GURPS) into the Stat Sheet's own cells, by the
publish tool's writers (the ones `flush` uses, `gm-publish sheet set
--help` lists the keys):
a key with no row on the sheet is a WARNING and left alone; an unknown
key refuses the block.

`names` rows are spellings to put right: every other block's text has
each export spelling (a whole word, case kept) replaced by the vault's,
wherever the `names` block sits; a new note's frontmatter is left alone.
With --wrapup, the Wrap-Up gets the `### Name Conflicts` table.

Every block plans against one staging area, in order, so a block sees
what an earlier one made. Without --write it prints each block's rows
under a `## N command target` line and writes nothing. With --write it
writes every selected block at once, or none of them (a refusal anywhere
writes nothing, and every refusal is listed), then checks the notes it
wrote. --skip leaves blocks out for later; --only writes just those.
"""

from __future__ import annotations

import argparse
import contextlib
import copy
import io
import os
import re
import shlex
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

import schema_rules
import section as sec
import stamp_entities as se
import vault_write as vw
import vaultlib as vl

HEAD_RE = re.compile(r"^=== (.*?)\s*$")
EXTRA = ("stamp", "note-new", "section", "names", "sheet")
NAME_CONFLICTS = "### Name Conflicts (export vs. vault canon)"
NOT_HERE = vw.NOT_IN_BATCH                 # read-only: run it on its own
PAST = {**vw.VERBS, "WOULD-STAMP": "STAMPED", "WOULD-REPLACE": "REPLACED",
        "WOULD-RENAME": "RENAMED", "WOULD-SET": "SET"}


@dataclass
class Block:
    n: int
    line: int
    command: str
    args: list[str]
    body: str
    rows: list[str] = field(default_factory=list)
    error: str = ""
    # names: (export spelling, vault spelling) -> places replaced
    renames: dict[tuple[str, str], int] = field(default_factory=dict)

    @property
    def label(self) -> str:
        target = next((a for a in self.args if not a.startswith("-")), "")
        return f"## {self.n} {self.command}" + (f" {target}" if target else "")


def parse_blocks(text: str) -> list[Block]:
    blocks: list[Block] = []
    body: list[str] = []
    for i, line in enumerate(text.splitlines(keepends=True), 1):
        m = HEAD_RE.match(line.rstrip("\r\n"))
        if m:
            if blocks:
                blocks[-1].body = "".join(body)
            elif "".join(body).strip():
                raise vw.WriteError(f"line 1: text before the first "
                                    f"'=== <command>' line")
            body = []
            try:
                words = shlex.split(m.group(1))
                error = ""
            except ValueError as e:
                # This block is refused; the others still plan.
                words = m.group(1).split()[:1] or ["?"]
                error = (f"line {i}: {e}: put a path or name holding an "
                         f"apostrophe or a space in double quotes")
            if not words:
                raise vw.WriteError(f"line {i}: '===' with no command")
            blocks.append(Block(len(blocks) + 1, i, words[0], words[1:], "",
                                error=error))
        else:
            body.append(line[1:] if line.startswith("\\===") else line)
    if not blocks:
        raise vw.WriteError("no blocks: start each with '=== <command>'")
    blocks[-1].body = "".join(body)
    return blocks


def numbers(raw: str | None, count: int, flag: str) -> set[int]:
    if raw is None:
        return set()
    out = set()
    for part in raw.split(","):
        part = part.strip()
        if not part.isdigit() or not 1 <= int(part) <= count:
            raise vw.WriteError(f"{flag}: {part!r} is not a block number "
                                f"(1-{count})")
        out.add(int(part))
    return out


def _parse(parser_call, argv: list[str], what: str) -> argparse.Namespace:
    """An argparse parse whose complaint becomes a refusal, not an exit."""
    if "-h" in argv or "--help" in argv:
        raise vw.WriteError(f"{what}: --help is not for a block; run "
                            f"`gma vault-write <vault> {what} --help`")
    err = io.StringIO()
    try:
        with contextlib.redirect_stderr(err), \
                contextlib.redirect_stdout(io.StringIO()):
            return parser_call(argv)
    except SystemExit:
        msg = err.getvalue().strip().splitlines()
        last = re.sub(r"^\S+: error: ", "", msg[-1]) if msg else "bad arguments"
        raise vw.WriteError(f"{what}: {last}") from None


def find_note(batch: vw.Batch, raw: str) -> str:
    """`section.resolve_note`, with the vault's name index built once per
    batch, and notes an earlier block created found by name or alias. A
    bare name that both a note on disk and a new note answer to is refused
    as ambiguous; a path is taken as given."""
    names = getattr(batch, "batch_names", None)
    if names is None:
        names = sec.name_index(vl.vault_files(batch.vault))
        batch.batch_names = names       # type: ignore[attr-defined]
    want = vl.normalize(raw.removesuffix(".md"))
    staged = sorted(rel for rel, before in batch.originals.items()
                    if before is None and rel in batch.texts
                    and want in {vl.normalize(n) for n in (
                        Path(rel).stem,
                        *vl.frontmatter_aliases(batch.texts[rel]))})
    try:
        found = sec.resolve_note(batch, raw, names)
    except vw.WriteError:
        if len(staged) == 1:
            return staged[0]
        raise
    if staged and "/" not in raw and found not in staged:
        raise vw.WriteError(f"{raw!r} names {found} and the new "
                            f"{', '.join(staged)}: use the note's path")
    return found


def run_stamp(batch: vw.Batch, b: Block) -> None:
    ns = _parse(se.parse_args, [str(batch.vault), *b.args], "stamp")
    if ns.repair_canon or ns.write:
        raise vw.WriteError("stamp: --repair-canon and --write are not for "
                            "a batch (--write goes on the batch)")
    if b.body.strip():
        raise vw.WriteError("stamp takes no body")
    rel = ""
    # Built once per block, over the vault as earlier blocks left it.
    link = (se.vault_linker(batch, lambda message: batch.row(
        "WARNING", rel, "", message)) if se.needs_links(ns) else None)
    for raw in ns.files:
        rel = find_note(batch, raw)
        before = batch.read(rel)
        lines = before.splitlines(keepends=True)
        actions, _override, error = se.plan_file(rel, lines, ns, link)
        if error:
            raise vw.WriteError(f"{rel}: {'; '.join(actions)}")
        after = "".join(lines)
        if after != before:
            batch.put(rel, after)
            batch.row("WOULD-STAMP", rel, "", "; ".join(actions))
        else:
            batch.row("SKIP", rel, "", "already so")


def run_note_new(batch: vw.Batch, b: Block) -> None:
    if len(b.args) != 1:
        raise vw.WriteError("note-new takes one path")
    rel = vl.normalize_file_arg(b.args[0])
    if not rel.endswith(".md"):
        raise vw.WriteError(f"note-new: {rel} is not a .md path")
    if vl.extract_frontmatter(b.body) is None:
        raise vw.WriteError(f"note-new {rel}: the body must start with "
                            f"frontmatter between --- lines")
    text = b.body.rstrip("\r\n") + "\n"
    named = ""
    if schema_rules.nameless(rel, text):
        # An entity is never made nameless (#965): with no `name:` and no
        # `# heading`, the run sheet has no name of its own for it. The
        # name goes on the create row, so a dry run (or a batch that
        # writes nothing) says WOULD-CREATE and a written one CREATED.
        hides = vl.hidden_sections(batch.vault)
        fill = vl.name_fill(rel, text, hides, sections_read=hides is not None)
        if fill.new is None:
            batch.row("WARNING", rel, "", f"no name: {fill.why}, so name: is "
                      f"not set: name it yourself (add name:), or the run "
                      f"sheet has no name of its own for it")
        else:
            text = fill.new
            named = f'name: "{fill.name}", from {fill.source}'
    batch.create(rel, text)
    kind = (vl.extract_frontmatter(b.body) or {}).get("type", "")
    detail = "; ".join(d for d in (f"type: {kind}" if kind else "", named) if d)
    batch.row("WOULD-CREATE", rel, "", detail)


def text_left_open(body: list[str]) -> str:
    """What the text leaves open at its end (a code fence, an HTML comment
    or a %% comment), or "". Text that does would hide, or publish, what
    follows it in the note: an open fence switches off the gm-only fence
    below it (#738 review)."""
    return vw.comment_walk(body)[-1].open if body else ""


def check_text(rel: str, body: list[str], where: str) -> None:
    """Refuse text that would leave a fence or comment open below it."""
    left = text_left_open(body)
    if left:
        raise vw.WriteError(f"{rel}: the text for {where} leaves {'an' if left[0] == 'H' else 'a'} "
                            f"{left} open, which would change how the rest "
                            f"of the note reads; close it")


def check_lead_text(rel: str, body: list[str], at_top: bool) -> None:
    """The lead's own checks on the new text: no heading, marker, setext
    underline or frontmatter, and nothing left open."""
    if at_top and body[0].lstrip("\ufeff").strip() == "---":
        raise vw.WriteError(f"{rel}: the lead's text opens with '---', which "
                            f"would read as frontmatter")
    walk = vw.comment_walk(body)
    for i, ln in enumerate(body):
        if walk[i].code:
            continue
        if vw.ANY_MARKER_RE.search(ln):
            raise vw.WriteError(f"{rel}: the lead's text holds a gm-only or "
                                f"spoiler marker ({ln.strip()!r}); the lead "
                                f"is for text players may see in the note")
        if (i and vw.SETEXT_RE.match(ln) and body[i - 1].strip()
                and not walk[i - 1].code):
            raise vw.WriteError(f"{rel}: the lead's text line {ln.strip()!r} "
                                f"would turn the line above into a heading; "
                                f"put a blank line before it")
    for s in vw.parse("\n".join(body) + "\n").states:
        if s.heading is not None or s.marker is not None:
            raise vw.WriteError(
                f"{rel}: the lead's text holds a heading or a gm-only/spoiler "
                f"marker ({s.line.strip()!r}), which would end the lead")
    check_text(rel, body, "the lead")


def site_reading(batch: vw.Batch, rel: str, text: str) -> list[vl.BuildLine]:
    """The note's body lines as the build reads them for this site: the
    publish tool's strips and its section rules (the hidden sections, the
    note's type, the hidden callouts), with the code fences read from what
    is left (`build_lines`)."""
    kind = (vl.extract_frontmatter(text) or {}).get("type")
    try:
        states, _problems = vl.build_lines(
            text, vw.hidden_sections(batch.vault),
            note_type=kind if isinstance(kind, str) else None,
            callouts=vl.setting_or_builtin(batch.vault,
                                           "player_site.hide.callouts"))
    except (vl.PublishToolUnavailable, vl.SettingsUnavailable) as e:
        raise vw.WriteError(f"{rel}: the publish tool could not be asked "
                            f"whether the rest of the note still reads the "
                            f"same ({e}); nothing written") from e
    return states


def check_rest_unchanged(batch: vw.Batch, rel: str, old_text: str,
                         new_text: str) -> None:
    """The last word on a `section` write, the publish tool's under the
    site's section rules: every line below the written text (the lines the
    old and new note end with alike) reads, publishes and is code or not
    as before, so the text hid nothing and published nothing (#738 review:
    a loose fence, a %% in a code span, an open comment or a hidden
    section's heading did); and the written text reads where it lands as
    it reads on its own, so no fence left open above it takes it in. The
    lines are the build's own: split at `\n` alone, `\r` dropped."""
    old = site_reading(batch, rel, old_text)
    new = site_reading(batch, rel, new_text)
    same = 0
    while (same < min(len(old), len(new))
           and old[len(old) - 1 - same].written
           == new[len(new) - 1 - same].written):
        same += 1

    def view(b: vl.BuildLine) -> tuple[str | None, bool, bool]:
        return None if b.cut else b.line, b.published, b.in_code
    if same and ([view(b) for b in old[len(old) - same:]]
                 != [view(b) for b in new[len(new) - same:]]):
        raise vw.WriteError(f"{rel}: this text would change what the rest "
                            f"of the note shows (a fence or comment opened "
                            f"or closed, or a hidden section's heading); "
                            f"nothing written")
    top = 0
    while (top < min(len(old), len(new)) - same
           and old[top].written == new[top].written):
        top += 1
    mine = new[top:len(new) - same]
    alone = vw.tool_reading([b.written for b in mine], rel)
    for b, (kept, code) in zip(mine, alone):
        # A line hidden where it lands (in a gm-only block) hides nothing.
        if not b.cut and (b.line, b.in_code) != (kept, code):
            raise vw.WriteError(
                f"{rel}: the text would not read where it lands as it does "
                f"on its own: a code fence or comment left open above it "
                f"takes it in; nothing written")


def note_dropped(batch: vw.Batch, rel: str, old: str, new: str,
                 replace: bool) -> None:
    """A replace that loses a labelled block says so (a warning, never a
    refusal). A scene note is one scene, named by its file."""
    if not replace:
        return
    whole = vl.entity_type(vl.extract_frontmatter(old)) == "scene"
    for row in vw.dropped_blocks(old, new, Path(rel).stem if whole else ""):
        batch.rows.append(row)


def run_lead(batch: vw.Batch, rel: str, body: list[str],
             replace: bool) -> None:
    """A `section NOTE --lead` block (#738): write the note's lead, the text
    above its first heading or hidden block, below a `# Title` line, a
    gm-only block at the top (#760) or a paused scene's `## Paused` section
    (#758). A comment at the lead's top
    (the scene template's prompt) stays; any other comment in it refuses
    --replace, which would drop it. Nothing below the lead may read any
    differently afterwards."""
    text = batch.read(rel)
    doc = vw.parse(text)
    first, end, walk = vw.checked_lead(doc, rel,
                                       vw.hidden_sections(batch.vault))
    check_lead_text(rel, body, at_top=first == 0)
    lines = list(doc.lines)
    if replace:
        keep = first
        for i in range(first, end):
            w = walk[i - first]
            if w.inside or (w.touches and not w.code and lines[i].lstrip()
                            .startswith(("<!--", "%%"))):
                keep = i + 1
            elif lines[i].strip():
                break
        # A prompt kept is kept whole: lead text on its line would stay
        # behind, and the new text be put below it.
        mixed = [kept for kept, _code in vw.tool_reading(
            [ln.rstrip("\r\n") for ln in lines[first:keep]], rel)
            if kept is not None and kept.strip()] if keep > first else []
        if mixed:
            raise vw.WriteError(
                f"{rel}: the comment at the lead's top shares a line with "
                f"text ({mixed[0].strip()!r}); put the comment on a line of "
                f"its own, or edit it by hand")
        dropped = [lines[i].strip() for i in range(keep, end)
                   if walk[i - first].touches]
        if dropped:
            raise vw.WriteError(
                f"{rel}: the lead holds a comment ({dropped[0]!r}): --replace "
                f"would drop it; use --append, or edit around the comment")
        # Text read with `section --lead` holds that comment too: it is
        # matched, not written twice.
        kept = [ln.strip() for ln in lines[first:keep] if ln.strip()]
        solid = [i for i, ln in enumerate(body) if ln.strip()]
        if kept and [body[i].strip() for i in solid[:len(kept)]] == kept:
            body = body[solid[len(kept) - 1] + 1:]
            while body and not body[0].strip():
                body = body[1:]
            if not body:
                raise vw.WriteError(f"{rel}: no text to write below the "
                                    f"lead's comment")
        solid = [i for i in range(keep, end) if lines[i].strip()]
        if solid:
            # Only the old text goes: the blank lines round it, and a last
            # line with no line end, are the note's own and stay as they are.
            a, z = solid[0], solid[-1] + 1
            new = [ln + doc.eol for ln in body]
            if z == len(lines) and not lines[z - 1].endswith(("\n", "\r")):
                new[-1] = new[-1][:-len(doc.eol)]
            new_text = "".join(lines[:a] + new + lines[z:])
        else:
            new_text = vw.place(doc, end, body)
        verb = "WOULD-REPLACE"
    else:
        above = next((lines[i] for i in range(end - 1, first - 1, -1)
                      if lines[i].strip()), "")
        glue = bool(above.lstrip().startswith("|")
                    and body[0].lstrip().startswith("|")
                    or vw.LIST_RE.match(above) and vw.LIST_RE.match(body[0]))
        new_text = vw.place(doc, end, body, glue=glue)
        verb = "WOULD-ADD"
    if new_text == text:
        verb = "UNCHANGED"   # the text already there (#784)
    check_rest_unchanged(batch, rel, text, new_text)
    batch.put(rel, new_text)
    batch.row(verb, rel, "§(lead)", f"{len(body)} lines")
    note_dropped(batch, rel, text, new_text, replace)


def run_section(batch: vw.Batch, b: Block) -> None:
    ap = argparse.ArgumentParser(prog="section", add_help=False)
    ap.add_argument("note")
    ap.add_argument("heading", nargs="?")
    ap.add_argument("--lead", action="store_true")
    how = ap.add_mutually_exclusive_group()
    how.add_argument("--append", action="store_true")
    how.add_argument("--replace", action="store_true")
    ns = _parse(ap.parse_args, b.args, "section")
    if ns.lead and ns.heading is not None:
        raise vw.WriteError("section: a HEADING or --lead, not both")
    if not ns.lead and ns.heading is None:
        raise vw.WriteError("section: name a HEADING or --lead (the text "
                            "above the note's first heading)")
    if not b.body.strip():
        raise vw.WriteError("section: no text to write")
    rel = find_note(batch, ns.note)
    if ns.lead:
        run_lead(batch, rel, [ln.rstrip("\r") for ln in b.body
                              .replace("\r\n", "\n").strip("\n").split("\n")],
                 ns.replace)
        return
    text = batch.read(rel)
    path = [p.strip() for p in ns.heading.split("/")]
    pin = sec.PIN_RE.match(path[0])
    level = None
    if pin:
        level, path[0] = len(pin.group(1)), pin.group(2)
    found = vl.find_section(text, path, level=level)
    if found is None:
        raise vw.WriteError(f"{rel} has no section {ns.heading!r}")
    if isinstance(found, list):
        raise vw.WriteError(f"{ns.heading!r} matches more than one heading "
                            f"in {rel}: " + "; ".join(found) + ". "
                            + sec.advice(found))
    start, _end = found
    doc = vw.parse(text)
    head = next((h for h in doc.heads if h.idx == start), None)
    if head is None:
        raise vw.WriteError(f"{rel}: cannot place text under {ns.heading!r}")
    body = [ln.rstrip("\r") for ln in b.body.replace("\r\n", "\n")
            .strip("\n").split("\n")]
    check_text(rel, body, f"section {ns.heading!r}")
    for ln in body:
        m = re.match(r"^(#{1,6})\s", ln)
        if m and len(m.group(1)) <= head.level:
            raise vw.WriteError(
                f"section {ns.heading!r} in {rel}: the text holds a heading "
                f"({ln.strip()!r}) at or above the section's own level, "
                f"which would end the section")
    end = vw.section_end(doc, head)
    # The section's own text: up to its first deeper heading, which stays.
    stop = next((h.idx for h in doc.heads
                 if head.idx < h.idx < end and h.level > head.level), end)
    if ns.replace:
        hidden = [s for s in doc.states if head.idx < s.lineno - 1 < stop
                  and s.marker in vw.OPENERS]
        if hidden:
            raise vw.WriteError(
                f"section {ns.heading!r} in {rel} holds a gm-only or spoiler "
                f"block: --replace would drop it; use --append, or edit "
                f"around the block")
        lines = list(doc.lines)
        if not lines[head.idx].endswith("\n"):
            lines[head.idx] += doc.eol
        cut = stop
        while cut > head.idx + 1 and not lines[cut - 1].strip():
            cut -= 1
        blank = head.idx + 1 < len(lines) and not lines[head.idx + 1].strip()
        new = [doc.eol] if blank else []
        new += [ln + doc.eol for ln in body]
        if cut == stop and stop < len(lines):
            new.append(doc.eol)
        lines[head.idx + 1:cut] = new
        new_text = "".join(lines)
        verb = "WOULD-REPLACE"
    else:
        glue = False
        if vl.fenced_headings("\n".join(body)):
            # Text with a sub-heading goes at the section's end, but never
            # inside a gm-only block still open there.
            at = vw.out_of_hiding(doc, head, end)
        else:
            at = vw.out_of_hiding(doc, head, stop)
            if vw._listy(body[0]):
                # A list item or table row joins the section's list, as
                # `log` places it: above a gm-only block that follows it.
                joined = vw.list_end(doc, head, stop, body[0])
                if joined is not None:
                    at, glue = joined
        at = vw._before_dataview(doc, head, at)
        new_text = vw.place(doc, at, body, glue=glue,
                            tight=bool(vw.LIST_RE.match(body[0])))
        verb = "WOULD-ADD"
    if new_text == text:
        verb = "UNCHANGED"   # the text already there (#784)
    check_rest_unchanged(batch, rel, text, new_text)
    batch.put(rel, new_text)
    batch.row(verb, rel, f"§{ns.heading}", f"{len(body)} lines")
    note_dropped(batch, rel, text, new_text, ns.replace)


# The sheet tool's line kinds, as batch rows.
SHEET_ROWS = {"set": "WOULD-SET", "same": "SKIP", "missing": "WARNING"}


def run_sheet(batch: vw.Batch, b: Block) -> None:
    """A `sheet PC-NOTE KEY=VALUE...` block (#749): the publish tool sets
    the vitals on the note as the batch holds it, and the batch writes the
    result with everything else. Without Node or the tool the block is
    refused: the values would otherwise be dropped without a word."""
    if b.body.strip():
        raise vw.WriteError("sheet takes no body")
    if not b.args:
        raise vw.WriteError("sheet: name the PC's note, then KEY=VALUE pairs")
    note, pairs = b.args[0], b.args[1:]
    bad = [p for p in pairs if p.startswith("-") or "=" not in p]
    if bad:
        raise vw.WriteError(f"sheet: {bad[0]!r} is not KEY=VALUE "
                            f"(--write goes on the batch)")
    if not pairs:
        raise vw.WriteError("sheet: give at least one KEY=VALUE")
    rel = find_note(batch, note)
    try:
        answer = vl.run_sheet_set(batch.vault, rel, batch.read(rel), pairs)
    except vl.PublishToolUnavailable as e:
        raise vw.WriteError(f"sheet {rel}: {e}; nothing written") from e
    if answer.get("changed"):
        batch.put(rel, answer["markdown"])
    for line in answer["lines"]:
        kind = line.get("kind") if isinstance(line, dict) else None
        text = str(line.get("text", "")).strip() if isinstance(line, dict) else ""
        batch.row(SHEET_ROWS.get(str(kind), "WARNING"), rel, "", text)


def name_pairs(b: Block) -> list[tuple[str, str]]:
    pairs: list[tuple[str, str]] = []
    for i, line in enumerate(b.body.splitlines(), 1):
        if not line.strip():
            continue
        cols = [c.strip() for c in line.split("\t")]
        if len(cols) != 2 or not all(cols) or cols[0] == cols[1]:
            raise vw.WriteError(f"names row {i}: want 'export spelling<TAB>"
                                f"vault spelling', two different names")
        pairs.append((cols[0], cols[1]))
    if not pairs:
        raise vw.WriteError("names: no rows")
    return pairs


def apply_names(names: list[Block], blocks: list[Block]) -> None:
    """Put each `names` row's vault spelling in place of its export
    spelling in every other block's body, longest spelling first, whole
    words only; a body's frontmatter (a new note's) is left alone. Counts
    land on the `names` block that gave the row."""
    pairs: dict[str, tuple[Block, str]] = {}
    for nb in names:
        try:
            for old, new in name_pairs(nb):
                if pairs.get(old, (nb, new))[1] != new:
                    raise vw.WriteError(f"names: {old!r} is given two vault "
                                        f"spellings")
                pairs[old] = (nb, new)
                nb.renames.setdefault((old, new), 0)
        except vw.WriteError as e:
            nb.error = str(e)
    if not pairs or any(nb.error for nb in names):
        return
    pattern = re.compile(r"(?<!\w)(?:" + "|".join(
        re.escape(o) for o in sorted(pairs, key=len, reverse=True))
        + r")(?!\w)")

    def swap(m: re.Match) -> str:
        nb, new = pairs[m.group(0)]
        nb.renames[(m.group(0), new)] += 1
        return new
    for b in blocks:
        if b in names or b.error:
            continue
        if b.command == "log":          # a row's first column is a path
            b.body = "".join(
                (row.split("\t", 1)[0] + "\t"
                 + pattern.sub(swap, row.split("\t", 1)[1]))
                if "\t" in row else row
                for row in b.body.splitlines(keepends=True))
            continue
        fm = re.match(r"(?s)\A---\r?\n.*?\r?\n---\r?\n", b.body)
        head = fm.group(0) if fm else ""
        b.body = head + pattern.sub(swap, b.body[len(head):])


def run_names(batch: vw.Batch, b: Block) -> None:
    ap = argparse.ArgumentParser(prog="names", add_help=False)
    ap.add_argument("--wrapup")
    ns = _parse(ap.parse_args, b.args, "names")
    for (old, new), count in b.renames.items():
        if count:
            batch.row("WOULD-RENAME", "", "", f"{old} -> {new}: {count} "
                      f"place{'s' if count != 1 else ''}")
        else:
            batch.row("WARNING", "", "", f"names: {old!r} is in no block")
    if ns.wrapup:
        table = [NAME_CONFLICTS, "",
                 "| Export said | Vault canon | Applied |",
                 "|-------------|-------------|---------|"]
        table += [f"| {old} | {new} | {count} place"
                  f"{'s' if count != 1 else ''} |"
                  for (old, new), count in b.renames.items() if count]
        run_writer(batch, Block(b.n, b.line, "wrapup-add", [ns.wrapup],
                                "\n".join(table) + "\n"))


def run_writer(batch: vw.Batch, b: Block) -> None:
    if "--write" in b.args:
        raise vw.WriteError(f"{b.command}: --write goes on the batch, not a "
                            f"block")
    ns = _parse(vw.build_parser().parse_args,
                [str(batch.vault), b.command, *b.args], b.command)
    if b.command == "status" and getattr(ns, "show", False):
        raise vw.WriteError("status --show only reads: run it on its own")
    if b.command == "scene-played" and bool(ns.dropped) == bool(ns.session):
        raise vw.WriteError("scene-played: --session or --dropped, one of "
                            "them")
    if b.command in vw.NO_STDIN and b.body.strip():
        raise vw.WriteError(f"{b.command} takes no body")
    vw.COMMANDS[b.command](batch, ns, b.body)


def run_block(batch: vw.Batch, b: Block) -> None:
    if b.command == "stamp":
        run_stamp(batch, b)
    elif b.command == "note-new":
        run_note_new(batch, b)
    elif b.command == "section":
        run_section(batch, b)
    elif b.command == "names":
        run_names(batch, b)
    elif b.command == "sheet":
        run_sheet(batch, b)
    elif b.command in vw.COMMANDS and b.command not in NOT_HERE:
        if b.command == "threads":
            # The vault as earlier blocks left it, not as found on disk:
            # built again for each threads block.
            batch.scope = None
            vw.threads_scope(batch, {rel: t for rel, t in batch.texts.items()
                                     if batch.originals.get(rel) != t})
        run_writer(batch, b)
    else:
        known = sorted(set(vw.COMMANDS) - NOT_HERE) + list(EXTRA)
        raise vw.WriteError(f"unknown command {b.command!r}; one of: "
                            + ", ".join(known))


def _snapshot(batch: vw.Batch) -> tuple:
    return (dict(batch.texts), dict(batch.originals), len(batch.rows),
            None if batch._listing is None else dict(batch._listing),
            len(batch.after_write), len(batch.after),
            copy.copy(batch.tally), copy.deepcopy(batch.scope))


def _restore(batch: vw.Batch, snap: tuple) -> None:
    texts, originals, rows, listing, aw, af, tally, scope = snap
    batch.texts, batch.originals = texts, originals
    del batch.rows[rows:]
    batch._listing = listing
    del batch.after_write[aw:]
    del batch.after[af:]
    batch.tally, batch.scope = tally, scope


def checks(vault: Path, written: list[str]) -> list[str]:
    """The Validate checks, on exactly the notes written: their rows."""
    script = Path(__file__).with_name("vault_check.py")
    notes = [r for r in written if r.endswith(".md")]
    if not notes:
        return []
    runs: list[list[str]] = []
    folders = sorted({Path(r).parent.as_posix() for r in notes})
    for folder in folders:
        # A note at the vault's top: the whole vault (rows are filtered).
        runs.append(["frontmatter"] if folder == "." else
                    ["frontmatter", "--folder", folder])
    runs.append(["relationships", *[a for r in notes for a in ("--file", r)]])
    pcs = [r for r in notes if r.startswith("Characters/PCs/")
           and not r.endswith("_Story.md")]
    if pcs:
        runs.append(["pc-body", *[a for r in pcs for a in ("--file", r)]])
    for r in notes:
        fm = vl.extract_frontmatter((vault / r).read_text(encoding="utf-8"))
        if (fm or {}).get("type") in vl.WRAP_UP_TYPES:
            runs.append(["wrapup", "--file", r])
    out: list[str] = []
    for argv in runs:
        p = subprocess.run([sys.executable, str(script), str(vault), *argv],
                           capture_output=True, text=True, encoding="utf-8",
                           errors="replace",
                           env={**os.environ, "PYTHONUTF8": "1",
                                "PYTHONIOENCODING": "utf-8"})
        mine = set(notes)
        keep = [ln for ln in p.stdout.splitlines()
                if ln.startswith(("ERROR", "WARNING", "ASK"))
                and ln.split("\t")[1:2] and ln.split("\t")[1] in mine]
        what = " ".join(argv[:1] + argv[2:3]) if argv[0] == "frontmatter" \
            else argv[0]
        out.append(f"# check {what}: {len(keep)} rows (exit {p.returncode})")
        out.extend(keep)
        if p.stderr.strip() and (p.returncode not in (0, 1)
                                 or "Traceback" in p.stderr):
            out.append(f"WARNING\t\t\tcheck {what} failed: "
                       f"{p.stderr.strip().splitlines()[-1]}")
    return out


def run(args: argparse.Namespace) -> int:
    vault: Path = args.vault
    files = args.file if isinstance(args.file, list) else [args.file]
    blocks: list[Block] = []
    try:
        for name in files:
            try:
                text = (vw.read_stdin() if name == "-" else
                        Path(name).read_text(encoding="utf-8-sig"))
            except (OSError, UnicodeDecodeError, vw.WriteError) as e:
                print(f"ERROR\t{name}: cannot read as UTF-8 text "
                      f"({e.__class__.__name__})")
                return 1
            try:
                more = parse_blocks(text)
            except vw.WriteError as e:
                raise vw.WriteError(f"{name}: {e}") from None
            for b in more:
                b.n = len(blocks) + 1
                blocks.append(b)
        skip = numbers(args.skip, len(blocks), "--skip")
        only = numbers(args.only, len(blocks), "--only")
    except vw.WriteError as e:
        print(f"ERROR\t{e}\n# nothing written")
        return 1
    if skip and only:
        print("ERROR\t--skip and --only do not go together\n# nothing written")
        return 1
    chosen = [b for b in blocks if (b.n in only if only else b.n not in skip)]
    left_out = [b.n for b in blocks if b not in chosen]
    batch = vw.Batch(vault)
    # A tie may point at a note a later entity-new block makes.
    import entity_new
    batch.coming = entity_new.coming_types(chosen)
    # Every names block's rows apply, even one left out of this run
    # (written with an earlier part); only a chosen one writes its table.
    apply_names([b for b in blocks if b.command == "names"], chosen)
    names = [b for b in chosen if b.command == "names"]
    # `names` runs last: its table goes in a Wrap-Up a block makes.
    for b in [b for b in chosen if b not in names] + names:
        if b.error:                     # refused when it was read
            continue
        snap = _snapshot(batch)
        try:
            try:
                run_block(batch, b)
            except vw.WriteError:
                raise
            except Exception as e:      # a refusal, never a traceback
                raise vw.WriteError(f"{e.__class__.__name__}: {e}") from e
            b.rows = batch.rows[snap[2]:]
        except vw.WriteError as e:
            _restore(batch, snap)
            b.error = str(e)
            earlier = [n for n in left_out if n < b.n]
            if earlier:
                b.error += (f" ({'blocks' if len(earlier) > 1 else 'block'} "
                            f"{', '.join(map(str, earlier))} "
                            f"{'are' if len(earlier) > 1 else 'is'} left "
                            f"out: does this block need "
                            f"{'one of them' if len(earlier) > 1 else 'it'}?)")
    refused = [b for b in chosen if b.error]
    if not refused:
        try:
            vw.check_fences(batch, "".join(b.body for b in chosen))
        except vw.WriteError as e:
            print(f"ERROR\t{e}\n# nothing written")
            return 1
    wrote = False
    if args.write and not refused:
        try:
            written = vw.apply(batch, [*([("batch", ["--wrapup"])]
                                          if args.wrapup else []),
                                    *[(b.command, b.args) for b in chosen]])
        except vw.RestoreFailed as e:
            print(f"ERROR\t{e}")
            print("# files were left changed: restore them from the list above")
            return 1
        except vw.WriteError as e:
            print(f"ERROR\t{e}\n# nothing written")
            return 1
        wrote = True
        for ask in batch.after_write:
            try:
                ask()
            except Exception as e:      # the files are written
                batch.row("WARNING", "", "", f"a check after writing failed "
                          f"({e.__class__.__name__}: {e})")
    out: list[str] = []
    for b in blocks:
        if b in chosen:
            out.append(b.label)
            if b.error:
                out.append(f"ERROR\t\t\t{b.error}")
            for r in b.rows:
                verb, _, rest = r.partition("\t")
                out.append(f"{PAST.get(verb, verb) if wrote else verb}\t{rest}")
        else:
            out.append(f"{b.label}\t(left out)")
    rows = [r for b in chosen for r in b.rows]
    tail = batch.rows[sum(len(b.rows) for b in chosen):]
    out.extend(tail)

    def count(*verbs: str) -> int:
        return sum(r.split("\t", 1)[0] in verbs for r in rows + tail)
    out.append(f"# blocks: {len(chosen)}  left out: {len(left_out)}  "
               f"refused: {len(refused)}  create: {count('WOULD-CREATE')}  "
               f"add: {count('WOULD-ADD')}  replace: {count('WOULD-REPLACE')}  "
               f"stamp: {count('WOULD-STAMP')}  "
               + "".join(f"{name}: {n}  " for name, n in (
                   ("moved", count("WOULD-MOVE")),
                   ("unchanged", count("UNCHANGED")),
                   ("set", count("WOULD-SET")),
                   ("closed", batch.tally["closed"]),
                   ("rested", batch.tally["rested"]),
                   ("woken", batch.tally["woken"]),
                   ("handed", batch.tally["handed"])) if n)
               + f"warnings: {count('WARNING', 'DROPPED')}")
    if refused:
        out.append(f"# nothing written: fix block"
                   f"{'s' if len(refused) > 1 else ''} "
                   + ", ".join(str(b.n) for b in refused)
                   + " in the file and run it again")
    elif wrote:
        out.append(f"# written: {len(written)} files")
        try:
            out.extend(checks(vault, written))
        except Exception as e:          # the files are written
            out.append(f"WARNING\t\t\tthe checks after writing failed "
                       f"({e.__class__.__name__}: {e}); run gma vault-check")
    else:
        out.append("# plan only: nothing written (add --write)")
    sys.stdout.write("\n".join(out) + "\n")
    if batch.after:
        print("\n".join(batch.after))
    return 1 if refused else 0
