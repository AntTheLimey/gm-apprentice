#!/usr/bin/env python3
"""migrate_vault.py: the migration checks that read and write vault files
alone: templates, the schema mirror, and the small per-release fixes."""

from __future__ import annotations

import datetime
import hashlib
import json
import posixpath
import re
import unicodedata
from collections.abc import Callable
from pathlib import Path
from typing import Literal, NamedTuple

import links
import relink
import threads as th
import update_record
from migrate_core import (CHOICE, PERSON, WILL, Check, Item, StepFailed,
                          edit_frontmatter, plugin_tool, write_text_atomic)
from schema_rules import system_id as _system_id
from schema_rules import TEMPLATE_NAMES, nameless
from template_compare import compare, summary
from vault_check import (PLAY_RECORD_TYPES, WRAP_TYPES, ask_publish_tool,
                         publish_list_sets, shared_threads_tool_too_old,
                         unparseable_files, wrapup_filename_findings)
from vaultlib import (WRAP_UP_TYPES, find_section_lines, fence_step, StateUnreadable, campaign_overview,
                      delete_key, effectively_empty, opens_a_block, entity_type, extract_frontmatter, is_active_pc, out_of_play,
                      set_key, frontmatter_span, name_fill, NOT_UTF8, UNEDITABLE,
                      hidden_sections,
                      parse_version, plugin_version,
                      read_held, read_stamp, settings,
                      SettingsUnavailable, settings_unset, settings_written,
                      vault_files, vault_layout,
                      wrapup_filename)
from vaultlib import (ARCHIVE_DIR, LINK_RE, agent_files, inside_spans, is_record_copy,
                      link_aliases, link_lines, link_name, normalize)

SHARED = Path(__file__).resolve().parent.parent
TEMPLATES = SHARED / "templates"
HISTORY = SHARED / "template-history.json"

STAT_BLOCK_RE = re.compile(r"^\{STAT BLOCK:.*?\}[ \t]*$", re.M | re.S)
GENERIC_BLOCK = "### Stats\n\n{System stat block.}"


def vault_system(vault: Path) -> str | None:
    """The vault's game system, aliases mapped to the file ids; None when
    the vault records none. A vault on the settings file records it in
    `vault.system` and nowhere else. For a vault with no settings file yet
    (the scaffold's and the midwife's first contact) the Campaign
    Overview's `game_system` is read, then the adventure brief's
    `system`."""
    found = _system_id(settings(vault).get("vault.system"))
    if found or vault_layout(vault) == "new":
        return found
    # The brief's type is written `adventure-brief`; older notes used `_`.
    for wanted, key in ((("campaign_overview",), "game_system"),
                        (("adventure-brief", "adventure_brief"), "system")):
        for _rel, text in vault_files(vault):
            fm = extract_frontmatter(text) or {}
            if entity_type(fm) in wanted and _system_id(fm.get(key)):
                return _system_id(fm.get(key))
    return None


def _stat_block(kind: str, system: str | None, source: Path) -> str:
    base = "coc-7e" if system == "coc-7e-regency" else system
    if not base:
        return GENERIC_BLOCK
    for folder in ((f"{kind}-stats", "npc-stats") if kind == "creature"
                   else ("npc-stats",)):
        path = source / folder / f"{base}.md"
        if path.is_file():
            lines = path.read_text(encoding="utf-8").strip().split("\n")
            kept = []
            for line in lines:
                if "**Reputation**" in line:
                    if system != "coc-7e-regency":
                        continue
                    line = re.sub(r"\s*<!--.*?-->", "", line).rstrip()
                kept.append(line)
            return "\n".join(kept)
    return GENERIC_BLOCK


def pc_template_name(system: str | None, source: Path = TEMPLATES) -> str:
    """The PC sheet template a vault of this system gets: `pc-{system}.md`,
    or `pc-generic.md` for no system or one with no sheet of its own."""
    return (f"pc-{system}.md" if system and (source / f"pc-{system}.md").is_file()
            else "pc-generic.md")


def templates_for(system: str | None, source: Path = TEMPLATES,
                  skip_missing: bool = False) -> dict[str, str]:
    """What `_Templates/` holds for a vault of this system, built from the
    template folder `source`: vault filename -> text. `skip_missing` leaves
    out a template an older release's folder does not have."""
    def read(name: str) -> str | None:
        path = source / name
        if skip_missing and not path.is_file():
            return None
        return path.read_text(encoding="utf-8")

    out: dict[str, str] = {}
    for src, name in TEMPLATE_NAMES.items():
        text = read(src)
        if text is None:
            continue
        if src in ("npc.md", "creature.md"):
            block = _stat_block(src[:-3], system, source)
            text = STAT_BLOCK_RE.sub(lambda _m: block, text, count=1)
        out[name] = text
    pc = pc_template_name(system, source)
    text = read(pc)
    if text is not None:
        out[pc] = text
    if system == "fitd":
        text = read("crew-fitd.md")
        if text is not None:
            out["crew-fitd.md"] = text
    return out


def expected_templates(vault: Path) -> dict[str, str]:
    """What `_Templates/` should hold: vault filename -> text."""
    return templates_for(vault_system(vault))


def normalise(text: str) -> str:
    """The text with trailing blanks, CRLFs and runs of blank lines gone:
    a template a model copied by hand differs that way and no other."""
    lines = [line.rstrip() for line in text.replace("\r\n", "\n").split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def text_hash(text: str) -> str:
    return hashlib.sha256(normalise(text).encode("utf-8")).hexdigest()


def _same(a: str, b: str) -> bool:
    return normalise(a) == normalise(b)


def _same_entry(a: str, b: str) -> bool:
    """Two mirror entries that differ only in where lines wrap are the same."""
    return " ".join(a.split()) == " ".join(b.split())


REGENCY_LINE_NOTE_RE = re.compile(r"[ \t]*<!--.*?-->")
COC_FAMILY = ("coc-7e", "coc-7e-regency")
# The template's own Reputation line, as the Regency build writes it.
REPUTATION_LINE_RE = re.compile(r"^\*\*Reputation\*\* \{", re.M)


def _without_setup_comment(text: str) -> str:
    """The text with the setup comment gone from its Reputation line, the
    form `npc-stats/coc-7e.md` holds before vault setup processes it."""
    return "\n".join(
        REGENCY_LINE_NOTE_RE.sub("", line) if "**Reputation**" in line
        else line for line in text.split("\n"))


def _regency_build(system: str | None, name: str, current: str) -> str | None:
    """The Regency Cthulhu build of a CoC stat-block template, when
    `current` is one: its Reputation stat line (processed or not) is the
    mark. The vault's stamped system does not decide it: a Regency campaign
    stamped plain `coc-7e` must not lose the line to an overwrite (#311)."""
    if system not in COC_FAMILY or not REPUTATION_LINE_RE.search(current):
        return None
    return templates_for("coc-7e-regency").get(name)


# A PC template named for Regency, as the plugin ships it (`pc-coc-7e-regency.md`)
# or as a vault holds it (`_Template_PC_CoC_7e_Regency.md`); not any note that
# has "regency" in its name.
REGENCY_PC_NAME_RE = re.compile(r"(?i)(?:^|[_-])pc[_-].*regency.*\.md$")


def _regency_pc_template(vault: Path) -> bool:
    folder = vault / "_Templates"
    try:
        return any(f.is_file() and REGENCY_PC_NAME_RE.search(f.name)
                   for f in folder.iterdir())
    except OSError:
        return False


def pc_template(vault: Path) -> tuple[list[str], str]:
    """(the `_Templates/` names a new PC note is made from, the first found
    winning; the plugin's template, for a vault holding none of them). It
    is the one the templates check keeps: the system's sheet, the generic
    one for a vault with no system, and the Regency sheet in a CoC vault
    that holds one."""
    system = vault_system(vault)
    if system == "coc-7e" and _regency_pc_template(vault):
        return sorted(f.name for f in (vault / "_Templates").iterdir()
                      if f.is_file() and REGENCY_PC_NAME_RE.search(f.name)), \
            pc_template_name("coc-7e-regency")
    name = pc_template_name(system)
    return [name], name


GENERIC = "generic"   # the history's key for a vault with no known system


def _released_hashes(system: str | None) -> dict[str, dict[str, str | None]]:
    """template-history.json: system -> vault filename -> {hash: the last
    release that wrote it, or null}, for what releases wrote for that
    system (scripts/template_history.py drops the old ones). A system the history does not know gets
    the generic templates, so it is read as generic. Missing or unreadable,
    no template counts as released (all are choices)."""
    try:
        data = json.loads(HISTORY.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(data, dict):
        return {}
    found = data.get(system if system in data else GENERIC)
    return found if isinstance(found, dict) else {}


# A top-level frontmatter key the template leaves blank (`campaign: ""`, `tags: []`, `age:`, `play_date: null`,
# `chapter: "[[]]"`) is the vault's to fill in, and so is `campaign` whatever placeholder a template gives it: its value
# is not a difference from the plugin's text, and an overwrite keeps it (#366). The cost, taken knowingly: a later
# release that changes such a key's value can never clean an older default out of a vault's copy.
BLANK_VALUE_RE = re.compile(r"""^[ \t]*(?:""|''|\[\]|null|~|"\[\[\]\]")?[ \t]*(?:#.*)?$""")
FILL_IN_BY_NAME = frozenset({"campaign"})
TOP_KEY_RE = re.compile(r"^([A-Za-z_][\w-]*):(.*)$")


def _frontmatter_blocks(text: str) -> tuple[list[str], dict[str, tuple[int, int]]]:
    """The text's lines (endings kept) and, for each top-level frontmatter key,
    the span of lines its value takes: the key's line and the lines under it,
    less any blank or comment-only lines that end it. Empty when the text has
    no frontmatter, or one this cannot split safely (a line at the margin that
    is not a key, a list item or a comment; a key given twice)."""
    lines = text.splitlines(keepends=True)
    def bare(i: int) -> str:
        return lines[i].rstrip("\r\n")
    if not lines or bare(0).lstrip("\ufeff") != "---":
        return lines, {}
    end = next((i for i in range(1, len(lines)) if bare(i) == "---"), None)
    if end is None:
        return lines, {}
    blocks: dict[str, tuple[int, int]] = {}
    key, start = None, 1
    for i in range(1, end + 1):
        m = TOP_KEY_RE.match(bare(i)) if i < end else None
        if i < end and not m and bare(i)[:1] not in ("", " ", "\t", "#", "-"):
            return lines, {}
        if i == end or m:
            if key is not None:
                if key in blocks:
                    return lines, {}
                stop = i
                while stop > start + 1 and (not bare(stop - 1).strip()
                                            or bare(stop - 1).lstrip().startswith("#")):
                    stop -= 1
                blocks[key] = (start, stop)
            key, start = (m.group(1), i) if m else (None, i)
    return lines, blocks


def _fill_in_keys(template: str) -> set[str]:
    lines, blocks = _frontmatter_blocks(template)
    out = set()
    for key, (a, b) in blocks.items():
        m = TOP_KEY_RE.match(lines[a].rstrip("\r\n"))
        if key in FILL_IN_BY_NAME or (b - a == 1 and m and BLANK_VALUE_RE.match(m.group(2))):
            out.add(key)
    return out


def _with_values(target: str, source: str, keys: set[str]) -> str:
    """`target` with each of `keys` given the value `source` has for it, where
    both have the key; everything else in `target` is kept as it is."""
    t_lines, t_blocks = _frontmatter_blocks(target)
    s_lines, s_blocks = _frontmatter_blocks(source)
    newline = "\r\n" if "\r\n" in target else "\n"
    swaps = sorted(((t_blocks[k], s_blocks[k]) for k in keys
                    if k in t_blocks and k in s_blocks), reverse=True)
    for (a, b), (c, d) in swaps:
        taken = [line.rstrip("\r\n") + newline for line in s_lines[c:d]]
        t_lines[a:b] = taken
    return "".join(t_lines)


# A plain name for each template the plugin ships (by its file in
# skills/shared/templates/), for what the GM is told about it.
TEMPLATE_LABELS = {
    "adventure-brief.md": "Adventure Brief",
    "campaign-overview.md": "Campaign Overview",
    "chapter.md": "Chapter",
    "character-story.md": "character story",
    "clue.md": "Clue",
    "creature.md": "Creature",
    "crew-fitd.md": "crew sheet",
    "document.md": "Document",
    "event.md": "Event",
    "faction.md": "Faction",
    "heritage.md": "Heritage",
    "image-guidance.md": "Image Guidance",
    "item.md": "Item",
    "location.md": "Location",
    "npc.md": "NPC",
    "organization.md": "Organization",
    "pc-coc-7e-regency.md": "Regency sheet",
    "pc-coc-7e.md": "Call of Cthulhu character sheet",
    "pc-dnd-5e-2024.md": "D&D character sheet",
    "pc-fitd.md": "Forged in the Dark character sheet",
    "pc-generic.md": "character sheet",
    "pc-gurps-4e.md": "GURPS character sheet",
    "pc-pf2e.md": "Pathfinder character sheet",
    "plan.md": "Plan",
    "prop.md": "Prop",
    "scene.md": "Scene",
    "session-plan.md": "Session Plan",
    "session-wrap.md": "Session Wrap-Up",
    "session.md": "Session",
    "world-domain.md": "World Domain",
    "world-flags.md": "world flags",
    "world-index.md": "world index",
}
_SHIPPED_NAME = {vault_name: src for src, vault_name in TEMPLATE_NAMES.items()}


def template_label(name: str) -> str:
    """The plain name of the template a vault holds as `_Templates/<name>`;
    the file name when it has none."""
    return TEMPLATE_LABELS.get(_SHIPPED_NAME.get(name, name), name)


DATALESS = 0x40000000   # macOS UF_DATALESS: iCloud holds the file, not the disk


def _unreadable_reason(path: Path) -> str:
    """Why a template that read as empty is a read problem: a shipped
    template is never empty."""
    try:
        st = path.stat()
    except OSError as e:
        return e.strerror or e.__class__.__name__
    if getattr(st, "st_flags", 0) & DATALESS:
        return "iCloud has not downloaded it to this computer"
    if st.st_size > 0:
        return (f"it read as empty, though it holds {st.st_size} "
                f"byte{'s' * (st.st_size != 1)}")
    return "it is empty"


def _unreadable(name: str, path: Path, reason: str) -> Item:
    return Item(f"template-unreadable:{name}", PERSON, [
        f"_Templates/{name} could not be read ({reason}); left as it is. "
        f'Fix: brctl download "{path}" (iCloud), or check its permissions, '
        f"then run the update again."])


def _empty_on_disk(name: str, what: str = "0 bytes on disk") -> Item:
    """A template that truly holds nothing: no download brings it back."""
    return Item(f"template-unreadable:{name}", PERSON, [
        f"_Templates/{name} is empty ({what}); left as it is. Fix: "
        f"restore it from a backup, or delete it so the update copies the "
        f"plugin's, then run the update again."])


def _is_empty_on_disk(path: Path) -> bool:
    try:
        st = path.stat()
    except OSError:
        return False
    return st.st_size == 0 and not getattr(st, "st_flags", 0) & DATALESS


def _release_of(released: dict[str, str | None] | list[str],
                hashes: set[str]) -> tuple[bool, str | None]:
    """(is any of `hashes` a released text, the last release that wrote it
    when the history names one)."""
    found = hashes & set(released)
    if not found:
        return False, None
    if isinstance(released, dict):
        named = sorted((v for h in found if isinstance(v := released.get(h), str)),
                       key=parse_version)
        return True, named[-1] if named else None
    return True, None


def _today() -> str:
    return datetime.date.today().isoformat()


def find_templates(vault: Path) -> list[Item]:
    """Each template is decided by rule, in order: missing, copied; not
    readable, said so and left alone; the plugin's text, nothing; an older
    release's text, unedited, updated; the GM's own, asked once (keep or
    take) and the answer remembered in the update record against both
    texts, so it is asked again only when one of them changes."""
    return _survey_templates(vault)[0]


def same_templates(vault: Path) -> dict[str, update_record.TemplateEntry]:
    """A record entry for each template that is the plugin's text, as it
    is now: what `gma update` writes at the end of a run that did work."""
    return _survey_templates(vault)[1]


def _survey_templates(vault: Path) -> tuple[
        list[Item], dict[str, update_record.TemplateEntry]]:
    """find_templates' items, and the entries of the templates found the
    same as the plugin's."""
    folder = vault / "_Templates"
    items: list[Item] = []
    system = vault_system(vault)
    released = _released_hashes(system)
    regency_released = _released_hashes("coc-7e-regency")
    regency_pc = _regency_pc_template(vault)
    record = update_record.load(vault)
    found_plugin = plugin_version()
    version = found_plugin[0] if found_plugin else "unknown"
    try:
        stamp = read_stamp(vault)
    except StateUnreadable:   # the gate reports it
        stamp = None
    behind = stamp is not None and version != "unknown" \
        and parse_version(stamp) < parse_version(version)
    same: dict[str, update_record.TemplateEntry] = {}
    try:   # "leave" answers an older update kept before the record existed
        held_left = read_held(vault)["left"]
    except (StateUnreadable, OSError):
        held_left = set()

    def entry(name: str, file_text: str, shipped: str, why: str,
              state: Literal["plugin", "gms"] = "plugin",
              matches: str | None = version,
              decision: Literal["keep", "take"] | None = None
              ) -> update_record.TemplateEntry:
        return {"state": state, "matches": matches,
                "decision": decision, "file_sha": text_hash(file_text),
                "shipped_sha": text_hash(shipped), "plugin": version,
                "on": _today(), "why": why}

    def remember(*entries: tuple[str, update_record.TemplateEntry]) -> None:
        # The templates found the same as the plugin's ride along with any
        # write; a run that changes nothing writes nothing.
        update_record.record_templates(vault, dict(entries), refresh=same)

    for name, text in expected_templates(vault).items():
        path = folder / name
        label = template_label(name)
        current = ""
        if path.is_file():
            try:
                current = path.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                items.append(_unreadable(name, path, "it is not UTF-8 text"))
                continue
            except OSError as e:
                items.append(_unreadable(
                    name, path, e.strerror or e.__class__.__name__))
                continue
            if not current:
                items.append(_empty_on_disk(name) if _is_empty_on_disk(path)
                             else _unreadable(name, path, _unreadable_reason(path)))
                continue
            if not current.strip():
                items.append(_empty_on_disk(name, "only blank lines"))
                continue
            regency = _regency_build(system, name, current)
            if regency is not None:
                text = regency
        elif regency_pc and system == "coc-7e" and name.startswith("pc-"):
            continue   # the Regency PC template is the one in use

        filled = _fill_in_keys(text)
        mine = current if path.is_file() else text
        written = _with_values(text, mine, filled)

        if not path.is_file():
            def copy(_value: str | None, path: Path = path, text: str = text,
                     written: str = written, name: str = name) -> list[str]:
                write_text_atomic(path, written)
                remember((name, entry(name, written, text,
                                      f"The vault had no copy, so the plugin's "
                                      f"{version} text was copied in.")))
                return [f"Added the missing {template_label(name)} template."]

            items.append(Item(f"template:{name}", WILL,
                              [f"copy the missing template _Templates/{name}"],
                              copy))
            continue
        # What releases wrote for a Regency build is the Regency list,
        # whatever system the vault is stamped (#355).
        regency_build = _regency_build(system, name, current) is not None
        shown = _with_values(
            _without_setup_comment(current) if regency_build else current,
            text, filled)
        if _same(shown, text):
            same[name] = entry(name, current, text,
                               f"It is the plugin's {version} text.")
            continue
        known = record["templates"].get(name)
        if isinstance(known, dict) and known.get("decision") == "keep" \
                and known.get("file_sha") == text_hash(current) \
                and known.get("shipped_sha") == text_hash(text):
            if behind:
                on = known.get("on") or "earlier"

                def kept(_value: str | None, label: str = label,
                         on: str = str(on)) -> list[str]:
                    return [f"Kept your {label} template (decided {on})."]

                items.append(Item(
                    f"template-kept:{name}", WILL,
                    [f"keep your {label} template (decided {on})"], kept))
            continue
        is_old, release = _release_of(
            (regency_released if regency_build else released).get(name, []),
            {text_hash(current), text_hash(_with_values(current, text, filled))})
        if is_old:
            was = release or "an earlier release"

            def update(_value: str | None, path: Path = path, text: str = text,
                       written: str = written, name: str = name,
                       label: str = label, was: str = was) -> list[str]:
                write_text_atomic(path, written)
                remember((name, entry(name, written, text,
                                      f"It was {was}'s text, unedited, so it "
                                      f"was updated to {version}.")))
                return [f"Updated the {label} template to {version} "
                        f"(it was {was}'s text, unedited)."]

            items.append(Item(
                f"template:{name}", WILL,
                [f"update the {label} template to {version} "
                 f"(it is {was}'s text, unedited)"], update))
            continue
        if known is None and f"template:{name}" in held_left:
            # An older update's "leave" is a keep; the record takes it over
            # on apply (plan writes nothing).
            def adopt(_value: str | None, name: str = name, text: str = text,
                      label: str = label, current: str = current) -> list[str]:
                remember((name, entry(
                    name, current, text,
                    f"The GM chose to keep their own {label} template "
                    f"(answered leave in an earlier update).",
                    state="gms", matches=None, decision="keep")))
                return [f"Kept your {label} template (you answered before)."]

            items.append(Item(
                f"template-kept:{name}", WILL,
                [f"keep your {label} template (you answered before)"], adopt))
            continue
        comparison = compare(shown, text)

        def choose(value: str | None, path: Path = path, text: str = text,
                   written: str = written, name: str = name,
                   label: str = label, current: str = current) -> list[str]:
            if value in ("keep", "leave"):
                # "leave" is a keep too: never the same question twice.
                remember((name, entry(
                    name, current, text,
                    f"The GM chose to keep their own {label} template.",
                    state="gms", matches=None, decision="keep")))
                return [f"Kept your {label} template."]
            if value == "take":
                write_text_atomic(path, written)
                remember((name, entry(
                    name, written, text,
                    f"The GM chose the plugin's {version} {label} template.",
                    decision="take")))
                return [f"Took the plugin's {label} template."]
            raise StepFailed(f"template:{name} takes keep or take")

        items.append(Item(
            f"template:{name}", CHOICE,
            [f"Your {label} template differs from every release of the "
             f"plugin's. Keep yours, or take the plugin's?"],
            choose, wants="keep or take",
            detail={"file": f"_Templates/{name}", "label": label,
                    # What the GM is shown: an answer names it (gma update).
                    "texts_sha": hashlib.sha256(
                        (current + "\0" + text).encode("utf-8")).hexdigest(),
                    "comparison": comparison.as_dict(),
                    "summary": summary(comparison)}))
    return items, same


def _read(path: Path) -> str:
    """The file's text with its own line endings kept."""
    try:
        with path.open("r", encoding="utf-8", newline="") as f:
            return f.read()
    except (OSError, UnicodeDecodeError) as e:
        raise StepFailed(f"{path.parent.name}/{path.name} cannot be read "
                         f"({e.__class__.__name__})") from e


# --- schema mirror ------------------------------------------------------------

SECTION = "## Type-Specific Fields"
ENTRY_RE = re.compile(r"^\*\*([^*:\n]+):\*\*")


def _section_span(text: str) -> tuple[int, int] | None:
    start = re.search(rf"^{re.escape(SECTION)}[ \t]*\r?$", text, re.M)
    if not start:
        return None
    nxt = re.search(r"^## ", text[start.end():], re.M)
    return start.end(), start.end() + nxt.start() if nxt else len(text)


def _ends_entry(line: str) -> bool:
    """A line that is not a continuation of the entry above it."""
    bare = line.strip()
    return (not bare or bare == "---" or bare.startswith(("<!--", "#"))
            or bool(ENTRY_RE.match(bare)))


def _entry_spans(text: str) -> dict[str, tuple[int, int]]:
    """Type -> (start, end) offsets in `text` of each `**Type:** …` entry
    under `## Type-Specific Fields`: the entry line and its continuation
    lines, ending before the blank line, comment, rule or heading that
    follows. The end excludes the last line's line ending."""
    span = _section_span(text)
    if span is None:
        return {}
    out: dict[str, tuple[int, int]] = {}
    current: tuple[str, int, int] | None = None
    for m in re.finditer(r"[^\n]*\n|[^\n]+", text[span[0]:span[1]]):
        raw = m.group(0)
        line = raw.rstrip("\r\n")
        at = span[0] + m.start()
        entry = ENTRY_RE.match(line)
        if entry or (current and _ends_entry(line)):
            if current:
                out[current[0]] = (current[1], current[2])
            current = None
        if entry:
            current = (entry.group(1).strip(), at, at + len(line))
        elif current:
            current = (current[0], current[1], at + len(line))
    if current:
        out[current[0]] = (current[1], current[2])
    return out


def type_entries(text: str) -> dict[str, str]:
    """`**Type:** …` entries under `## Type-Specific Fields`, by type."""
    return {n: text[a:b] for n, (a, b) in _entry_spans(text).items()}


def find_schema_mirror(vault: Path) -> list[Item]:
    """Every pass: the vault's copy of the type fields matches the plugin's
    for every built-in type. Entries only the vault has are left alone."""
    path = vault / "_meta" / "entity-types.md"
    if not path.is_file():
        return []
    canonical = type_entries(
        (SHARED / "entity-schema.md").read_text(encoding="utf-8"))
    text = _read(path)
    mine = type_entries(text)
    if _section_span(text) is None:
        return []
    stale = [n for n in canonical if n in mine and not _same_entry(mine[n], canonical[n])]
    missing = [n for n in canonical if n not in mine]
    if not stale and not missing:
        return []

    def apply(_value: str | None) -> list[str]:
        new = _read(path)
        eol = "\r\n" if "\r\n" in new else "\n"

        def fit(name: str) -> str:
            return canonical[name].replace("\n", eol)

        for name in stale:
            a, b = _entry_spans(new)[name]
            new = new[:a] + fit(name) + new[b:]
        order = list(canonical)
        for name in missing:
            have = _entry_spans(new)
            before = next((p for p in reversed(order[:order.index(name)])
                           if p in have), None)
            if before is not None:
                at = have[before][1]
                new = f"{new[:at]}{eol}{eol}{fit(name)}{new[at:]}"
            else:
                span = _section_span(new)
                assert span is not None
                rest = new[span[0]:].lstrip("\r\n")
                tail = f"{eol}{eol}{rest}" if rest else eol
                new = f"{new[:span[0]]}{eol}{eol}{fit(name)}{tail}"
        write_text_atomic(path, new)
        return ([f"updated the {n} entry" for n in stale]
                + [f"added the {n} entry" for n in missing])

    lines = ([f"update the {n} entry in _meta/entity-types.md (your edits "
              f"inside that entry are replaced)" for n in stale]
             + [f"add the {n} entry to _meta/entity-types.md" for n in missing])
    return [Item("schema-mirror", CHOICE, lines, apply)]


def _words(vault: Path | None) -> dict | None:
    """The publish tool's `relationships words --json` (for `vault`, the
    vault's own list), or None when it could not answer: no node, no tool,
    a failure, or an answer that is not what it should be."""
    args = ["relationships", "words", "--json"]
    if vault is not None:
        args += ["--vault", str(vault)]
    try:
        code, out, _err = plugin_tool(args)
    except StepFailed:
        return None
    if code != 0:
        return None
    try:
        data = json.loads(out)
    except ValueError:
        return None
    if (not isinstance(data, dict)
            or not isinstance(data.get("predicates"), list)
            or not all(isinstance(p, dict) and isinstance(p.get("type"), str)
                       for p in data["predicates"])):
        return None
    return data


def _squash(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _table_cells(line: str) -> list[str]:
    body = line.rstrip("\r\n").strip()
    if body.startswith("|"):
        body = body[1:]
    if body.endswith("|"):
        body = body[:-1]
    return body.split("|")


# --- small per-release checks -------------------------------------------------

def _wrapup_target(rel: str, text: str) -> str | None:
    """Chapter_CC_Session_NN_Wrap_Up.md beside the note, or None."""
    name = wrapup_filename(rel, extract_frontmatter(text) or {})
    return posixpath.join(posixpath.dirname(rel), name) if name else None


def _relink_items(vault: Path, item_id: str, verb: str,
                  moves: list[tuple[str, str | None, str]]) -> list[Item]:
    """One choice for every move relink accepts, and one person row for
    each it cannot make. `moves` is (from, to or None, why-if-None). A move
    with a link that could mean either of two notes (or an alias that the
    new name would capture) is for a person: a rename must not settle it."""
    ok: list[tuple[str, str, int]] = []
    person: list[str] = []
    taken: set[str] = set()
    for src, dst, why in moves:
        if dst is not None and relink.name_key(dst) in taken:
            dst, why = None, f"another note would also become {dst}"
        if dst is not None:
            try:
                plan = relink.plan(vault, src, dst)
            except relink.ToolTooOld:
                dst, why = None, ("the site's publish tool is older than this "
                                  "needs; update it (the repin step), then "
                                  "run the plan again")
            except relink.RelinkError as e:
                dst, why = None, str(e)
            else:
                alias = plan.alias_warnings
                if plan.unsure or alias:
                    dst = None
                    why = (f"{len(plan.unsure)} link(s) could mean either "
                           f"note; settle them first, then rename"
                           if plan.unsure else alias[0])
                else:
                    taken.add(relink.name_key(dst))
                    ok.append((src, dst, len(plan.changes)))
                    continue
        person.append(f"{src}\t{why}")

    def apply(_value: str | None) -> list[str]:
        done = []
        for src, dst, shown in ok:
            # Planned again against the vault as the earlier moves left it:
            # what the GM was shown is what is done, and nothing is claimed
            # that was not.
            try:
                fresh = relink.plan(vault, src, dst)
            except relink.RelinkError as e:
                raise StepFailed(f"{src}: {e}") from e
            if fresh.unsure or len(fresh.changes) != shown:
                raise StepFailed(
                    f"{src}: the links it would change are no longer the "
                    f"ones shown ({'some could now mean either note' if fresh.unsure else 'the count changed'}); "
                    f"nothing more was renamed, run the migration again")
            try:
                relink.apply(fresh)
            except relink.RelinkError as e:
                raise StepFailed(f"{src}: {e}") from e
            done.append(f"{verb}d {src} to {dst}")
        return done

    items = []
    if ok:
        items.append(Item(item_id, CHOICE,
                          [f"{verb} {s} to {d} and update {n} link(s) to it"
                           for s, d, n in ok], apply))
    if person:
        items.append(Item(item_id, PERSON, person))
    return items


def find_wrapup_filenames(vault: Path) -> list[Item]:
    """Every pass: an old-pattern Wrap-Up filename, renamed with every link
    to it on a yes. A name that cannot be worked out, or is taken, is
    left for a person."""
    moves: list[tuple[str, str | None, str]] = []
    for rel, text in vault_files(vault):
        if entity_type(extract_frontmatter(text) or {}) not in WRAP_TYPES:
            continue
        if not any(f.level == "WARNING" for f in wrapup_filename_findings(rel)):
            continue
        moves.append((rel, _wrapup_target(rel, text),
                      "old Wrap-Up filename; its chapter or session number "
                      "cannot be read from the note, so the new name is "
                      "unknown"))
    return _relink_items(vault, "wrapup-filenames", "rename", moves)


AGENT_BLOCK_UNREADABLE = "agent-block-unreadable:"
AGENT_BLOCK_BROKE = "\x00unreadable:"   # an apply line the update files as Could not read


def find_skeleton(vault: Path) -> list[Item]:
    """Every pass: the folders and `_meta/` schema files a vault's skeleton
    lacks, as vault_scaffold.py defines it. Only adds, and a file that
    exists is never touched. `_Templates/` files are the `templates`
    check's. The one-off pages are not added here: they can publish. The
    Timeline is `find_timeline_page`'s; the others are never added."""
    import vault_scaffold as vs    # it imports this module

    found = plugin_version()
    try:
        pieces = [p for p in vs.missing(
            vault, vault_system(vault), campaign=vault.resolve().name,
            version=found[0] if found else "", templates=False,
            pages=False)
            if p.rel not in vs.NEW_FILES]
    except vs.ScaffoldError as e:
        raise StepFailed(str(e)) from e
    if not pieces:
        return []

    def apply(_value: str | None) -> list[str]:
        try:
            vs.build(vault, pieces)
        except vs.ScaffoldError as e:
            raise StepFailed(str(e)) from e
        return [f"created {vs.shown(p)}" for p in pieces]

    return [Item("skeleton", WILL,
                 [f"create {vs.shown(p)}" for p in pieces], apply)]


def find_agent_block(vault: Path) -> list[Item]:
    """Every pass: the plugin's block in the vault's CLAUDE.md (and
    AGENTS.md, if it has one), as agent_block.py writes it. Only the text
    between its markers changes; a file whose BEGIN marker has no END is
    left as it is and said."""
    import agent_block

    changes, problems = agent_block.plan(vault)
    items = [Item(f"{AGENT_BLOCK_UNREADABLE}{n}", PERSON, [line])
             for n, line in enumerate(problems)]
    if changes:
        def apply(_value: str | None) -> list[str]:
            # Planned again: a file may have changed since the find. One
            # that broke since is said here, as the find would have.
            fresh, broke = agent_block.plan(vault)
            # Only files that broke since the find are new; the find
            # already said the rest. The prefix routes them to Could not
            # read in the update.
            return agent_block.write(vault, fresh) + [
                AGENT_BLOCK_BROKE + line for line in broke
                if line not in problems]
        items.append(Item("agent-block", WILL,
                          [f"write the plugin's block in {c.rel}"
                           for c in changes], apply))
    return items


def find_timeline_page(vault: Path) -> list[Item]:
    """Every pass: the Timeline page, for a vault with no page of
    `type: timeline`. `vault_write.py timeline` needs one to write to. The
    page starts empty, and a site's publish tool before 1.12.4 sends Events
    to an empty Timeline, so this waits for the repin."""
    import vault_scaffold as vs    # it imports this module

    found = plugin_version()
    try:
        pieces = [p for p in vs.missing(
            vault, vault_system(vault), campaign=vault.resolve().name,
            version=found[0] if found else "", templates=False)
            if p.rel == vs.TIMELINE]
    except vs.ScaffoldError as e:
        raise StepFailed(str(e)) from e
    if not pieces:
        return []

    def apply(_value: str | None) -> list[str]:
        try:
            vs.build(vault, pieces)
        except vs.ScaffoldError as e:
            raise StepFailed(str(e)) from e
        return [f"created {vs.TIMELINE}"]

    return [Item("timeline-page", WILL,
                 [f"create {vs.TIMELINE} (empty, for session timeline "
                  f"entries)"], apply)]


# --- the tone list in _meta ---------------------------------------------------


# --- per-session open threads in PC Current Status ---------------------------


# --- retired scene/session keys -----------------------------------------------


def _frontmatter_lines(text: str) -> list[str] | None:
    """The frontmatter lines of a note read with its line endings, or None
    when it has none that can be edited line by line."""
    lines = text.removeprefix("\ufeff").splitlines(keepends=True)
    end, error = frontmatter_span(lines)
    return None if error else lines[1:end]


def _notes_with(vault: Path, drop: Callable[[list[str], str], bool]
                ) -> list[str]:
    """The notes `drop(frontmatter, rel)` says hold something to remove.
    `_Templates/` is never walked: the `templates` check refreshes it."""
    found = []
    for rel, text in vault_files(vault, newline=""):
        fm = _frontmatter_lines(text)
        if fm is not None and drop(fm, rel):
            found.append(rel)
    return found


def _fm_type(fm: list[str]) -> str:
    return entity_type(extract_frontmatter("".join(["---\n", *fm, "---\n"]))
                       or {})


# --- scaffold notes made before play -------------------------------------------

# 1.12.52 (#717): the-midwife's adventure brief and `_World/` notes were written
# with no `createdSession`, so `vault-check stale-drafts` could not date them
# and reconcile never took them to canon. From 1.12.52 their templates carry
# `createdSession: ""` (made before play). An older DRAFT of those two types
# with no `createdSession` key and no `asOfSession` value (nothing at the
# table touched it) gets the blank one; a note with either is left alone.
SCAFFOLD_TYPES = frozenset({"adventure-brief", "world_domain"})
CREATED_KEY_RE = re.compile(r"""^["']?createdSession["']?[ \t]*:""")


def _unstamped_scaffold(fm: list[str], _rel: str) -> bool:
    if _fm_type(fm) not in SCAFFOLD_TYPES:
        return False
    vals = extract_frontmatter("".join(["---\n", *fm, "---\n"])) or {}
    return (vals.get("canon_status") == "DRAFT"
            and vals.get("source") != "play"
            and not any(CREATED_KEY_RE.match(line) for line in fm)
            and effectively_empty(vals.get("asOfSession")))


def find_scaffold_pre_play(vault: Path) -> list[Item]:
    """1.12.52: a DRAFT adventure brief or world note with no
    `createdSession` gets `createdSession: ""`, the stamp for a note made
    before play, so stale-drafts can date it and reconcile can promote it."""
    found = _notes_with(vault, _unstamped_scaffold)
    if not found:
        return []

    def apply(_value: str | None) -> list[str]:
        done = []
        for rel in found:
            def change(fm: list[str], eol: str, rel: str = rel) -> None:
                if _unstamped_scaffold(fm, rel):
                    set_key(fm, "createdSession", '""', eol)
            edit_frontmatter(vault / rel, change)
            done.append(f'stamped createdSession: "" (made before play) in {rel}')
        return done

    return [Item("scaffold-pre-play", WILL,
                 [f'stamp {rel} as made before play (createdSession: "")'
                  for rel in found], apply)]


# --- the adventure brief's adventure_shape field ------------------------------

# 1.12.70 (#735). 1.12.68 shipped it marked 1.12.63, so a vault already
# past 1.12.63 never ran it (#745). The brief's `adventure_shape` took one of five words
# (linear, branching, hub-and-spoke, open-node, sandbox). It could not say
# what a GM chose ("a fixed spine with session 2 open"), so it misstated it,
# and it was read as the GM's decision. The shape is the brief's
# `### Adventure Shape` section, in the GM's words. The line goes as
# bookkeeping when the field is empty or the brief has that section written;
# a word in the field with no section to hold it is asked first.
SHAPE_KEY = "adventure_shape"
SHAPE_HEADING_RE = re.compile(r"^(#{2,3})[ \t]+Adventure Shape[ \t]*$", re.M)


def _shape_field(fm: list[str], _rel: str) -> bool:
    return (_fm_type(fm) == "adventure-brief"
            and any(line.startswith(f"{SHAPE_KEY}:") for line in fm)
            and not opens_a_block(fm, SHAPE_KEY))


def _shape_written(text: str) -> bool:
    """Whether the brief's Adventure Shape section holds the GM's words
    (not only the template's {hint} or a comment)."""
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    m = SHAPE_HEADING_RE.search(text)
    if not m:
        return False
    rest = text[m.end():]
    stop = re.search(rf"^#{{1,{len(m.group(1))}}}[ \t]", rest, re.M)
    body = re.sub(r"<!--.*?-->", "", rest[:stop.start()] if stop else rest, flags=re.S)
    return any(line.strip() and not re.fullmatch(r"\{.*\}", line.strip(), re.S)
               for line in body.splitlines())


def _shape_kinds(vault: Path) -> tuple[list[str], dict[str, str]]:
    """(briefs whose line goes as bookkeeping, {brief: its word} for those
    with a word and no Adventure Shape writing to hold it)."""
    plain: list[str] = []
    asked: dict[str, str] = {}
    for rel in _notes_with(vault, _shape_field):
        text = (vault / rel).read_text(encoding="utf-8")
        value = (extract_frontmatter(text) or {}).get(SHAPE_KEY)
        word = "" if effectively_empty(value) else str(value).strip()
        if word and not _shape_written(text):
            asked[rel] = word
        else:
            plain.append(rel)
    return plain, asked


def _drop_shape(vault: Path, rels: list[str]) -> list[str]:
    done = []
    for rel in rels:
        said: list[str] = []

        def change(fm: list[str], _eol: str) -> None:
            if _shape_field(fm, rel):
                gone = delete_key(fm, SHAPE_KEY)
                if gone:
                    said.append(gone)
        edit_frontmatter(vault / rel, change)
        done += [f"removed {line.strip()} from {rel}" for line in said]
    return done


def find_adventure_shape(vault: Path) -> list[Item]:
    """1.12.70: the adventure brief's `adventure_shape` line is removed.
    The brief's `### Adventure Shape` section holds the shape."""
    plain, asked = _shape_kinds(vault)
    items: list[Item] = []
    if plain:
        items.append(Item(
            "adventure-shape", WILL,
            [f"remove {SHAPE_KEY} from {rel} (its Adventure Shape section "
             f"says the shape)" for rel in plain],
            lambda _v: _drop_shape(vault, _shape_kinds(vault)[0])))
    if asked:
        items.append(Item(
            "adventure-shape-word", CHOICE,
            [f"remove {SHAPE_KEY}: {word} from {rel} (the brief has no "
             f"Adventure Shape section written; write the shape there in "
             f"your own words first if you want it kept)"
             for rel, word in asked.items()],
            lambda _v: _drop_shape(vault, [r for r in _shape_kinds(vault)[1]
                                           if r in asked]),
            kind="removes"))
    return items


# --- a scene note's scene_type field ------------------------------------------

# 1.12.85 (#759). A scene note's `scene_type` named one of eight words
# (investigation, social, combat, chase, transition, horror, downtime, other)
# that nothing read: the frontmatter check only rejected a word off the list.
# It mixed a tone (horror) with what the players do, and any scene can turn
# into any of them. The line goes, value and all, as bookkeeping; the scene's
# prose says what it is. A value written as a block is left alone (one line
# cannot be cut from it safely).
SCENE_TYPE_KEY = "scene_type"


def _scene_type_field(fm: list[str], _rel: str) -> bool:
    return (_fm_type(fm) == "scene"
            and any(line.startswith(f"{SCENE_TYPE_KEY}:") for line in fm)
            and not opens_a_block(fm, SCENE_TYPE_KEY))


def _drop_scene_type(vault: Path) -> list[str]:
    done = []
    for rel in _notes_with(vault, _scene_type_field):
        said: list[str] = []

        def change(fm: list[str], _eol: str) -> None:
            if _scene_type_field(fm, rel):
                gone = delete_key(fm, SCENE_TYPE_KEY)
                if gone:
                    said.append(gone)
        edit_frontmatter(vault / rel, change)
        done += [f"removed {line.strip()} from {rel}" for line in said]
    return done


def find_scene_type(vault: Path) -> list[Item]:
    """1.12.85: a scene note's `scene_type` line is removed."""
    found = _notes_with(vault, _scene_type_field)
    if not found:
        return []
    return [Item("scene-type", WILL,
                 [f"remove {SCENE_TYPE_KEY} from {rel}" for rel in found],
                 lambda _v: _drop_scene_type(vault))]


# --- play records off a site with no publish list -----------------------------

# 1.12.39 (#692): the player site holds Play Notes and Export notes back by
# type only through a publish list. With no list, one without `publish:`
# publishes the raw table record. From 1.12.38 the writers file them with
# `publish: false`; older and hand-written ones get it here. A vault with a
# list is left alone: an unlisted note is already off, and `publish: false`
# would beat a GM who listed one on purpose. Both spellings of each type.
PLAY_RECORD_SPELLINGS = frozenset(
    set(PLAY_RECORD_TYPES) | {t.replace("-", "_")
                                      for t in PLAY_RECORD_TYPES})
PUBLISH_KEY_RE = re.compile(r"""^(["']?)publish\1[ \t]*:""")


def _unmarked_play_record(fm: list[str], _rel: str) -> bool:
    """A play record whose frontmatter has no top-level `publish:` key."""
    return (_fm_type(fm) in PLAY_RECORD_SPELLINGS
            and not any(PUBLISH_KEY_RE.match(line) for line in fm))


def find_play_records_publish(vault: Path) -> list[Item]:
    """1.12.39: on a vault with no publish list, `publish: false` is added
    to each Play Notes and Export note that has no `publish:` key, so the
    player site keeps the table record off. While the publish tool cannot
    say whether there is a list, nothing changes and the stamp waits."""
    found = _notes_with(vault, _unmarked_play_record)
    if not found:
        return []
    sets, answer = publish_list_sets(vault)
    if sets is not None:
        return []
    if answer.why:
        return [Item("play-records-publish-wait", PERSON,
                     [f"(vault)\tcould not ask the publish tool whether the "
                      f"vault has a publish list ({answer.why}), so "
                      f"{len(found)} play record note(s) without publish: "
                      f"false were left as they are; run the update again "
                      f"once it can be asked"], holds_stamp=True)]

    def apply(_value: str | None) -> list[str]:
        done = []
        for rel in found:
            def change(fm: list[str], eol: str, rel: str = rel) -> None:
                if _unmarked_play_record(fm, rel):
                    set_key(fm, "publish", "false", eol)
            edit_frontmatter(vault / rel, change)
            done.append(f"added publish: false to {rel}")
        return done

    return [Item("play-records-publish", WILL,
                 [f"add publish: false to {rel}, so the player site keeps "
                  f"this table record off" for rel in found], apply)]


# --- the PC roster note ------------------------------------------------------

# 1.12.71 (#729): the PC roster note (`_Campaign/Player Characters.md`) is
# retired. Every PC's player and status are on the PC's own note
# (`player_name`, `status`), which the session skills read with `vault-check
# active-pcs --all`, and the site makes its party page itself.
# `player-characters` is the type's older name. A record copy (`_archive/`,
# `_QA/`, `_midwife/`) is a record: neither deleted nor rewritten.
ROSTER_TYPES = frozenset({"pc_roster", "player-characters"})
TEMPLATE_DIRS = ("_Templates", "_templates")
ACTIVE_PCS = "gma vault-check <vault> active-pcs --all"


def _is_roster(text: str) -> bool:
    kind = entity_type(extract_frontmatter(text) or {})
    return kind.strip().lower() in ROSTER_TYPES


def _roster_files(vault: Path) -> list[tuple[str, bool]]:
    """(vault-relative path, is a template) of every file of a roster type:
    the notes (not the `_inbox/` staging area, not a record copy) and the
    vault's `_Templates/` copy, if it keeps one."""
    found = [(rel, False) for rel, text in vault_files(vault)
             if not is_record_copy(rel) and _is_roster(text)]
    # By the names the folder has on disk: on a disk blind to case the two
    # spellings are one folder.
    for root in sorted(d for d in vault.iterdir()
                       if d.is_dir() and d.name in TEMPLATE_DIRS):
        for path in sorted(root.rglob("*.md")):
            try:
                text = path.read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError):
                continue
            if _is_roster(text):
                found.append((path.relative_to(vault).as_posix(), True))
    return found


def _body(text: str) -> str:
    """A note's text after its frontmatter (all of it when it has none)."""
    lines = text.splitlines(keepends=True)
    close, _err = frontmatter_span(lines)
    return "".join(lines[close + 1:]) if close > 0 else text


# The heading the scaffold seeded ("# Player Characters"), the note's own
# name, or a template's placeholder: a heading that says nothing of a PC.
SEEDED_HEADING_RE = re.compile(r"^#{1,6}\s+(.*?)\s*#*$")
PLACEHOLDER_HEADING_RE = re.compile(r"^(\{\{.*\}\}|<%.*%>)$")


def _roster_written(text: str, stem: str = "") -> bool:
    """Whether a roster note holds writing: anything past its frontmatter
    beyond the one heading the scaffold seeded ("Player Characters", the
    note's own name `stem`, or a template's placeholder). A heading that
    links a PC or says anything else is writing. HTML comments are not."""
    body = re.sub(r"<!--.*?-->", "", _body(text), flags=re.S)
    lines = [line.strip() for line in body.splitlines() if line.strip()]
    if not lines:
        return False
    m = SEEDED_HEADING_RE.match(lines[0])
    if len(lines) > 1 or not m:
        return True
    said = m.group(1).strip()
    return not (normalize(said) in {"player characters", normalize(stem)}
                or PLACEHOLDER_HEADING_RE.match(said))


def _fold(name: str) -> frozenset[str]:
    """A name's words, in any script, case and accents set aside: "José
    Ruiz", "jose ruiz" and "李华" each fold to their words."""
    bare = "".join(c for c in unicodedata.normalize("NFKD", normalize(name))
                   if not unicodedata.combining(c))
    return frozenset(re.findall(r"[^\W_]+", bare))


def _is_pc(fm: dict) -> bool:
    return entity_type(fm).strip().lower() == "pc"


def _note_names(vault: Path, skip: set[str]) -> set[str]:
    """Every name a note outside `skip` and the record copies answers to,
    `normalize`d: its file name, `title` and aliases."""
    known: set[str] = set()
    for rel, text in vault_files(vault):
        if rel in skip or is_record_copy(rel):
            continue
        known.update(normalize(n) for n in _names_of(rel, extract_frontmatter(text) or {}))
    return known


def _names_of(rel: str, fm: dict) -> list[str]:
    names = [Path(rel).stem, *link_aliases(fm)]
    if isinstance(fm.get("title"), str) and fm["title"].strip():
        names.append(fm["title"])
    return names


ONE_LINK_RE = re.compile(r"""^(["']?)\[\[[^\[\]]+\]\]\1$""")
TABLE_SEPARATOR_RE = re.compile(r"^\s*\|?\s*:?-{3,}")


PC_COLUMNS = frozenset({"character", "characters", "pc", "pcs",
                        "investigator", "investigators", "name"})
HEADING_LINK_RE = re.compile(r"^#{2,6}\s+\[\[([^\[\]]+?)\]\]\s*$")
LIST_LINK_RE = re.compile(r"^\s*[-*+]\s+(?:\*\*)?\[\[([^\[\]]+?)\]\]")


def _cells(row: str) -> list[str]:
    """A table row's cells; a pipe inside a link (an alias) splits nothing."""
    held: list[str] = []

    def hold(m: re.Match[str]) -> str:
        held.append(m.group(0))
        return f"\0{len(held) - 1}\0"
    inner = LINK_RE.sub(hold, row.strip())
    inner = inner[1:] if inner.startswith("|") else inner
    inner = inner[:-1] if inner.endswith("|") else inner
    return [re.sub(r"\0(\d+)\0", lambda m: held[int(m.group(1))], c).strip()
            for c in inner.split("|")]


def _cell_name(cell: str) -> str:
    """The PC a cell names: its first link's target, else its words."""
    m = LINK_RE.search(cell)
    if m:
        return link_name(m.group(1).replace("\\|", "|"))
    return re.sub(r"[*_`]", "", cell).strip()


def _named_pcs(text: str) -> list[str]:
    """The PCs a roster note names, by the shapes a roster names them in:
    the cell under a table's Character (PC, Investigator, Name) header, a
    heading that is one link, and a list item that opens with a link. Any
    other link (an NPC in prose, a Player or Replaced column) names no PC,
    and a table with no such header names none: a guess at its column
    would hold the update on a player's name."""
    names: list[str] = []
    body = [ll.line.rstrip("\r\n") for ll in link_lines(text)
            if not ll.in_frontmatter and not ll.in_code]
    column: int | None = None
    in_table = False
    for i, line in enumerate(body):
        if not line.lstrip().startswith("|"):
            in_table = False
            m = HEADING_LINK_RE.match(line) or LIST_LINK_RE.match(line)
            if m:
                names.append(link_name(m.group(1).replace("\\|", "|")))
            continue
        if TABLE_SEPARATOR_RE.match(line):
            continue
        if not in_table:
            in_table = True
            column = None
            if i + 1 < len(body) and TABLE_SEPARATOR_RE.match(body[i + 1]):
                heads = [re.sub(r"[*_`]", "", c).strip().lower()
                         for c in _cells(line)]
                column = next((n for n, h in enumerate(heads)
                               if h in PC_COLUMNS), None)
            continue
        cells = _cells(line)
        if column is not None and column < len(cells):
            names.append(_cell_name(cells[column]))
    return list(dict.fromkeys(n for n in names if n.strip()))


# A Character cell still waiting for its PC ("TBD", "—", "(none yet)").
PLACEHOLDER_WORDS = frozenset({"tbd", "tba", "tbc", "none", "yet", "n", "a",
                               "na", "unknown", "vacant", "pending"})


PC_FIELDS = ("player_name", "status")


def _pc_notes(vault: Path) -> list[tuple[str, dict, set[str], list[frozenset[str]]]]:
    """(path, frontmatter, its `normalize`d names, their folded words) of
    every PC note: the live ones and the archived (`_archive/`: an archived
    PC has a note). A QA report or a Midwife draft is no PC's note."""
    out = []
    for rel, text in vault_files(vault):
        if is_record_copy(rel) and rel.split("/", 1)[0] != ARCHIVE_DIR:
            continue
        fm = extract_frontmatter(text) or {}
        if not _is_pc(fm):
            continue
        names = _names_of(rel, fm)
        out.append((rel, fm, {normalize(n) for n in names},
                    [w for w in (_fold(n) for n in names) if w]))
    return out


def _roster_pcs(vault: Path, rel: str, text: str) -> tuple[list[str], list[str]]:
    """(the PCs the roster note names, `_named_pcs`, that no PC note
    stands for; what the GM should know before it is deleted). A name is a
    PC note's when it is one of the note's names; one that only shares
    words with a PC note's name ("Bo" for "Bo Reyes") is taken as that PC
    and said, and so is a name only a note of another type answers to. A
    PC note it is taken for that has no player_name or status is said: the
    roster may be the only place they are written. A placeholder names no
    one."""
    pcs = _pc_notes(vault)
    known = _note_names(vault, {rel})
    missing: list[str] = []
    said: list[str] = []
    matched: dict[str, str] = {}   # PC note -> the roster's name for it
    for name in _named_pcs(text):
        words = _fold(name)
        if not words or words <= PLACEHOLDER_WORDS:
            continue
        exact = [p for p in pcs if normalize(name) in p[2]]
        partial = [p for p in pcs if any(w <= words or words <= w for w in p[3])]
        if exact or len(partial) == 1:
            pc = (exact or partial)[0][0]
            matched.setdefault(pc, name)
            if not exact:
                said.append(f'{rel}: takes "{name}" to be the PC {pc} (the '
                            f'names only partly match); if that is wrong, '
                            f'answer leave and make {name}\'s PC note')
        elif partial:
            said.append(f'{rel}: takes "{name}" to be one of the PCs '
                        f'{", ".join(p[0] for p in partial)} (the names only '
                        f'partly match); if none is, answer leave and make '
                        f'{name}\'s PC note')
        elif normalize(name) in known:
            said.append(f'{rel}: names "{name}", whose note is not a PC '
                        f'note (type: pc); what the roster says of them goes '
                        f'with it')
        else:
            missing.append(name)
    for pc, name in matched.items():
        fm = next(p[1] for p in pcs if p[0] == pc)
        lacks = [f for f in PC_FIELDS if not _value_set(fm.get(f))]
        if lacks:
            said.append(f"{pc} has no {' or '.join(lacks)}: copy what {rel} "
                        f"says of {name} there first, or it goes with it")
    return missing, said


def _value_set(value: object) -> bool:
    if isinstance(value, list):
        return any(_value_set(v) for v in value)
    return value is not None and str(value).strip() != ""


def _roster_match(vault: Path, gone: list[str]) -> links.Match:
    """The links that lead to the notes in `gone`: by their path, their
    name, or an alias no other note answers to. A link with no path to a
    name another live note shares is not one of them (it leads there once
    these go); a record copy of the name is no such note."""
    notes = sorted(relink._nfc(n) for n in relink._walk(vault, ".md"))
    gone_set = {relink._nfc(r) for r in gone}
    survivors = [n for n in notes if n not in gone_set and not is_record_copy(n)]
    stems = {normalize(Path(r).stem) for r in gone}
    take_bare = not any(normalize(Path(n).stem) in stems for n in survivors)
    known = _note_names(vault, set(gone))
    names = list(gone)
    for rel in gone:
        try:
            fm = extract_frontmatter((vault / rel).read_text(encoding="utf-8")) or {}
        except (OSError, UnicodeDecodeError):
            continue
        names += [a for a in link_aliases(fm) if normalize(a) not in known]
    # The notes a link can mean, record copies left out: an archived copy
    # of a roster at the vault's root would make its bare name two notes'
    # and stop the update (its links are never rewritten anyway).
    live = [n for n in notes if not is_record_copy(n)]
    try:
        return links._names_match(vault, names, live, take_bare)
    except links.LinksError as e:
        raise StepFailed(str(e)) from e


def _roster_unlink(vault: Path, gone: list[str]) -> links.Plan | None:
    """`gma links unlink`'s plan for every body link to the notes in `gone`,
    in every other note but a record copy: each becomes its display text,
    else the name as written. None when there is nothing to turn."""
    if not gone:
        return None
    gone_set = {relink._nfc(r) for r in gone}
    only = {relink._nfc(n) for n in relink._walk(vault, ".md")
            if relink._nfc(n) not in gone_set and not is_record_copy(n)}
    if not only:
        return None
    try:
        withheld = links._withheld_names(vault, gone)
        plan = links._plan(vault, set(), links._unlink_as(None, withheld),
                           only, _roster_match(vault, gone))
    except links.LinksError as e:
        raise StepFailed(str(e)) from e
    plan.kept = [k for k in plan.kept if k[3] != "frontmatter"]
    return plan if plan.texts or plan.kept else None


def _list_items(lines: list[str]) -> list[tuple[int, int]]:
    """The items of a block list (a key's lines after its own), as
    [start, end) indexes into `lines`."""
    items: list[tuple[int, int]] = []
    pad: int | None = None
    for i, line in enumerate(lines):
        if i == 0:
            continue
        stripped = line.lstrip()
        depth = len(line) - len(stripped)
        if stripped.startswith("- ") and (pad is None or depth <= pad):
            pad = depth
            items.append((i, i + 1))
        elif items and line.strip():
            items[-1] = (items[-1][0], i + 1)
    return items


ITEM_LINK_RE = re.compile(
    r"""^\s*(?:-\s+)?(?:([A-Za-z_][\w-]*):\s*)?(["']?)\[\[[^\[\]]+\]\]\2\s*$""")


def _only_the_link(line: str) -> bool:
    """A list line whose value is one link and nothing else: a list's own
    item (`- "[[X]]"`) or a relationship's `target:`."""
    m = ITEM_LINK_RE.match(line.rstrip("\r\n"))
    return m is not None and m.group(1) in (None, "target")


def _drop_fm_links(rel: str, text: str, match: links.Match
                   ) -> tuple[str, list[str], list[str]]:
    """`text` with each frontmatter value that links a deleted note taken
    out: a list item (a relationship entry whole), a flow list's item, or a
    one-link value emptied. (new text, what was taken out, what was left
    and why)."""
    import npc_merge   # it imports vault_write, which imports this module's peers

    hit: set[int] = set()
    for ll in link_lines(text):
        if not ll.in_frontmatter:
            continue
        for m in LINK_RE.finditer(ll.line):
            if not inside_spans(m.start(), ll.spans) and match(m.group(1)) is True:
                hit.add(ll.lineno)
    if not hit:
        return text, [], []
    try:
        blocks, close, eol = npc_merge.split_frontmatter(text, rel)
    except npc_merge.MergeError as e:
        return text, [], [f"the link to the PC roster in {rel}'s frontmatter: "
                          f"it cannot be edited ({e}); take it out by hand"]
    done: list[str] = []
    left: list[str] = []
    lineno = 2
    for block in blocks:
        first, count = lineno, len(block.lines)
        lineno += count
        rows = {first + i for i in range(count)} & hit
        if not rows or block.key is None:
            continue
        key = block.key
        handled: set[int] = set()
        tail = block.lines[0][len(block.lines[0].rstrip("\r\n")):] or eol
        if first in rows:
            rest = block.rest.strip()
            flow = npc_merge._flow_items(rest)
            if ONE_LINK_RE.match(rest):
                # The value is the link and nothing else (quoted or not).
                block.lines[0] = f'{key}: ""{tail}'
                done.append(f"emptied {key} in {rel} (it linked the PC roster)")
                handled.add(first)
            elif flow and key != "relationships":
                keep = [v for v in flow if not any(
                    match(m.group(1)) is True for m in LINK_RE.finditer(v))]
                if len(keep) < len(flow):
                    block.lines[0] = f"{key}: [{', '.join(keep)}]{tail}"
                    done += [f"took {v} out of {key} in {rel}"
                             for v in flow if v not in keep]
                    handled.add(first)
        # A block list only (`key:` with nothing after it): a `|` or `>`
        # text block's lines that start "- " are prose, never items.
        items = _list_items(block.lines) if not block.rest.strip() else []
        # An item goes whole only when each line of it that links the
        # roster is that link and nothing else, as the list's own value or
        # a relationship's target: an item with prose or another link
        # round it, or a relationship whose description links the roster,
        # is said, never cut.
        drop = [(a, b) for a, b in items
                if any(first + i in rows for i in range(a, b))
                and all(_only_the_link(block.lines[i])
                        for i in range(a, b) if first + i in rows)]
        handled |= {first + i for a, b in drop for i in range(a, b)}
        if rows - handled:
            # Prose around the link, a nested mapping, a shape not edited:
            # said, never guessed at.
            left.append(f"the link to the PC roster in {key} of {rel}: the "
                        f"update does not edit that form; take it out by hand")
        for a, b in reversed(drop):
            what = " ".join(line.strip() for line in block.lines[a:b])
            del block.lines[a:b]
            done.append(f"took {'the relationship ' if key == 'relationships' else ''}"
                        f"{what.lstrip('- ').strip()} out of {key} in {rel}")
        if drop and len(drop) == len(items):
            block.lines[0] = f"{key}: []{tail}"
    return npc_merge.join_frontmatter(text, blocks, close), done, left


def _agent_lines(vault: Path, gone: list[str]) -> list[str]:
    """PERSON rows for each line of the vault's own agent files (CLAUDE.md,
    AGENTS.md at its root) that points the agent at a roster note going,
    outside the plugin's managed block: the GM's prose is theirs to change."""
    import agent_block

    match = _roster_match(vault, gone)
    # A link, or the note's path ("_Campaign/Player Characters.md"); the bare
    # words "Player Characters" also name a folder or a heading.
    words = {r for r in gone if "/" in r} | {r[:-3] for r in gone if "/" in r}
    rows = []
    for name in agent_files(vault):
        try:
            text = (vault / name).read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        managed = False
        for lineno, line in enumerate(text.splitlines(), 1):
            bare = line.lstrip("﻿").strip()
            if bare.startswith(agent_block.BEGIN_PREFIX):
                managed = True
            if managed:
                managed = bare != agent_block.END
                continue
            linked = any(match(m.group(1)) is True for m in LINK_RE.finditer(line))
            if linked or any(w in line for w in words):
                rows.append(f"{name}:{lineno}\ttells the vault's agent to read "
                            f"the PC roster note, which this update deletes; "
                            f"change it to run `{ACTIVE_PCS}` instead "
                            f"(\"{bare[:80]}\")")
    return rows


def _fm_edits(vault: Path, gone: list[str], write: bool) -> list[str]:
    """Every frontmatter value outside a record copy that links the notes
    in `gone`, taken out (`write`) or, for the preview, said as it will be.
    The report's lines."""
    if not gone:
        return []
    match = _roster_match(vault, gone)
    gone_set = set(gone)
    lines: list[str] = []
    for rel, text in vault_files(vault, newline=""):
        if rel in gone_set or is_record_copy(rel):
            continue
        new, said, left = _drop_fm_links(rel, text, match)
        if write and new != text:
            write_text_atomic(vault / rel, new)
        if not write:
            said = [re.sub(r"^(took|emptied) ",
                           lambda m: {"took": "take ", "emptied": "empty "}[m.group(1)], s)
                    for s in said]
        lines += said + [f"{'left' if write else 'leave'} {row}" for row in left]
    return lines


def _retire(vault: Path, gone: list[str]) -> list[str]:
    """Turn every link to the notes in `gone` into plain words (frontmatter
    links taken out), delete them, and take them off the publish list. The
    report's lines."""
    done: list[str] = []
    plan = _roster_unlink(vault, gone)
    if plan is not None:
        try:
            links.apply(plan)
        except links.LinksError as e:
            raise StepFailed(str(e)) from e
        done += [f"turned {_links_in(plan, rel)} to the PC roster into "
                 f"plain words in {rel}" for rel in sorted(plan.texts)]
        done += [f"left {link} in {rel} as written: {links.KEPT[why]}"
                 for rel, _line, link, why in plan.kept]
    done += _fm_edits(vault, gone, write=True)
    listed, read = publish_list_sets(vault)
    on_list = set().union(*listed.values()) if listed else set()
    for rel in gone:
        (vault / rel).unlink()
        done.append(f"deleted {rel}")
    if listed is None and read.why:
        # A list that could not be read is not "no list": said, not passed.
        done += [f"left {rel} on the publish list, if it is there: the list "
                 f"could not be read ({read.why}); the site's doctor reports "
                 f"it until it comes off" for rel in gone]
    stale = [unicodedata.normalize("NFC", rel) for rel in gone
             if unicodedata.normalize("NFC", rel) in on_list]
    if stale:
        # Only the entries of the notes deleted here: an entry whose file is
        # away for now (moved out, not yet synced) keeps its decision.
        answer = ask_publish_tool(
            vault, ["manifest", "apply",
                    *[a for rel in stale for a in ("--prune-path", rel)]],
            site_optional=True)
        if answer.why or answer.data is None:
            why = answer.why or "the vault has no site to ask"
            done += [f"left {rel} on the publish list ({why}); the "
                     f"site's doctor reports it until the list is pruned"
                     for rel in stale]
        else:
            done += [f"took {rel} off the publish list" for rel in stale]
    return done


def _links_in(plan: links.Plan, rel: str) -> str:
    count = sum(1 for c in plan.changes if c.rel == rel)
    return f"{count} link{'s' if count != 1 else ''}"


class _Rosters(NamedTuple):
    empty: list[str]                # notes holding no writing
    written: list[str]              # notes holding writing, every PC with a note
    missing: dict[str, list[str]]   # note -> the PCs it names with no note
    said: list[str]                 # what the GM should know before `written` go
    templates: list[str]            # `_Templates/` copies holding no writing
    written_templates: list[str]    # `_Templates/` copies holding writing
    texts: dict[str, str]           # each written note's and copy's text as read


def _roster_kinds(vault: Path) -> _Rosters:
    """The roster notes and `_Templates/` copies, by what the update does
    with each (`_Rosters`)."""
    r = _Rosters([], [], {}, [], [], [], {})
    for rel, template in _roster_files(vault):
        text = (vault / rel).read_text(encoding="utf-8")
        if not _roster_written(text, Path(rel).stem):
            (r.templates if template else r.empty).append(rel)
            continue
        r.texts[rel] = text
        if template:
            # A copy the GM wrote in (the plugin never shipped one) names
            # no PC of the campaign: asked about, never held.
            r.written_templates.append(rel)
            continue
        lost, said = _roster_pcs(vault, rel, text)
        if lost:
            r.missing[rel] = lost
        else:
            r.written.append(rel)
            r.said.extend(said)
    return r


def _delete_lines(rels: list[str], why: str, sure: bool = True) -> list[str]:
    """`sure`: every PC's player and status are on the PC notes (nothing
    said says otherwise)."""
    held = ("; each PC's player and status are on the PC's own note"
            if sure else "")
    return [f"delete {rel} ({why}{held})" for rel in rels]


def _unlink_lines(vault: Path, gone: list[str]) -> list[str]:
    """The preview of what deleting `gone` does to other notes: body links
    turned to plain words, frontmatter values taken out."""
    plan = _roster_unlink(vault, gone)
    body = [] if plan is None else [
        f"turn {_links_in(plan, rel)} to the PC roster into plain words in "
        f"{rel}" for rel in sorted(plan.texts)]
    return body + _fm_edits(vault, gone, write=False)


def find_pc_roster_retired(vault: Path) -> list[Item]:
    """1.12.71: the PC roster note (`type: pc_roster` or
    `player-characters`) goes. One holding nothing but the heading the
    scaffold seeded is deleted, with any `_Templates/` copy holding no
    more. One holding writing (or a copy that does) is a question: its
    text goes, and the PC notes hold each PC's player and status; the
    question says first a roster name taken for a PC by part of its name,
    a name only a note of another type answers to, and a PC note with no
    player_name or status. One naming a PC that has no note waits, holding
    the stamp, until the PC notes are made. Every link to a note deleted
    becomes plain words (its display text, else the name), a frontmatter
    value linking it is taken out, and it comes off the publish list. A
    line of the vault's own agent files that sends the agent to the roster
    is said, for the GM to change."""
    r = _roster_kinds(vault)
    if not (r.empty or r.written or r.missing or r.templates
            or r.written_templates):
        return []
    items: list[Item] = []

    if r.empty or r.templates:
        def apply_empty(_value: str | None) -> list[str]:
            now = _roster_kinds(vault)
            done = _retire(vault, now.empty)
            for rel in now.templates:
                (vault / rel).unlink()
                done.append(f"deleted {rel}")
            return done
        items.append(Item(
            "pc-roster-retired", WILL,
            _delete_lines(r.empty, "the PC roster note; it holds no writing")
            + _delete_lines(r.templates, "the PC roster's template; it holds "
                                         "no writing")
            + _unlink_lines(vault, r.empty), apply_empty))

    if r.written or r.written_templates:
        asked = r.written + r.written_templates
        seen = dict(r.texts)

        def apply_written(_value: str | None) -> list[str]:
            # Only the text the GM was shown goes: one changed since is
            # asked about again (gma update's answer names it, texts_sha).
            for rel in asked:
                try:
                    now_text: str | None = (vault / rel).read_text(encoding="utf-8")
                except (OSError, UnicodeDecodeError):
                    now_text = None
                if now_text is not None and now_text != seen[rel]:
                    raise StepFailed(f"{rel} changed since you were asked; "
                                     f"nothing was deleted, run the update "
                                     f"again to see it as it is now")
            now = _roster_kinds(vault)
            done = _retire(vault, [x for x in now.written if x in r.written])
            for rel in now.written_templates:
                if rel in r.written_templates:
                    (vault / rel).unlink()
                    done.append(f"deleted {rel}")
            return done
        lines = (r.said
                 + _delete_lines(r.written, "the PC roster note and the text "
                                            "in it", sure=not r.said)
                 + _delete_lines(r.written_templates, "the PC roster's "
                                 "template and the text in it", sure=False)
                 + _unlink_lines(vault, r.written))
        shown = "\0".join(lines) + "".join(
            f"\0{rel}\0{seen[rel]}" for rel in sorted(seen))
        # Silence is not an answer (`leave` is): past the stamp the release
        # gate would never offer this again.
        items.append(Item(
            "pc-roster-written", CHOICE, lines, apply_written, kind="removes",
            holds_stamp=True,
            detail={"texts_sha": hashlib.sha256(shown.encode("utf-8")).hexdigest()}))

    if r.missing:
        items.append(Item(
            "pc-roster-pcs-missing", PERSON,
            [f"{rel}\tnames {name}, who has no PC note; make the PC's note "
             f"(with player_name and status) before the roster note can go"
             for rel, names in r.missing.items() for name in names],
            holds_stamp=True))

    agents = _agent_lines(vault, r.empty + r.written)
    if agents:
        items.append(Item("pc-roster-agent-files", PERSON, agents, notice=True))
    return items


# --- shared threads ------------------------------------------------------------

# 1.12.3: before the shared list, a thread several PCs shared was written
# word for word on each PC's Open threads. It moves to the Campaign
# Overview's `## Open Threads` once, naming those PCs; a bullet struck
# through whole is closed into the latest Wrap-Up. The editing is
# threads.py's, as `vw threads` uses it.
STRUCK_EVIDENCE = "struck through before the update"
NO_OVERVIEW = "no Campaign Overview to hold shared threads"
def _struck(bullet: str) -> str | None:
    """The text of a bullet struck through whole (`~~text~~`), else None."""
    b = bullet.strip()
    inner = b[2:-2]
    if len(b) > 4 and b[:2] == b[-2:] == "~~" and "~~" not in inner:
        return inner.strip()
    return None


def _shared_threads_plan(vault: Path) -> tuple[
        dict[str, str], list[tuple[str, str]], list[str]]:
    """(new text by note, (verb, what) per change, person rows): every edit
    worked out in memory, so a move or close that cannot be made is a
    person row before anything is written."""
    import session_context as sc

    files = list(sc.vault_files(vault))
    gone = out_of_play(vault)
    pcs = [rel for rel, _t, fm in files if is_active_pc(rel, fm, gone)]
    overview = campaign_overview((rel, fm) for rel, _t, fm in files)
    wraps = sorted((sc.campaign_order(rel, fm), rel) for rel, _t, fm in files
                   if entity_type(fm) in WRAP_UP_TYPES)
    wrapup = wraps[-1][1] if wraps else None

    texts: dict[str, str] = {}

    def text(rel: str) -> str:
        if rel not in texts:
            texts[rel] = _read(vault / rel)
        return texts[rel]

    # A thread is its whole bullet, wrapped lines and nested bullets
    # included; a template placeholder is none (see th.pc_thread_items).
    # One in or next to hidden text is never touched: one wholly hidden
    # is the GM's secret and is passed over; one that would otherwise
    # move or close is left with a notice. A group with any hidden copy
    # stays whole: moving the others would show its words to players.
    # Copies are grouped by their words on one line, whitespace collapsed
    # (the text the shared entry gets), so a wrap variant joins its group.
    holders: dict[str, list[tuple[str, th.PcThread]]] = {}
    struck: list[tuple[str, th.PcThread, str]] = []
    lines: list[tuple[str, str]] = []
    left: list[str] = []

    def near_hidden(rel: str, item: th.PcThread) -> None:
        if not item.fenced:
            left.append(f'{rel}\t"{th.lead(item.text)}" on '
                        f"{Path(rel).stem} left on the sheet: it sits "
                        f"next to hidden text")

    for rel in pcs:
        for item in th.pc_thread_items(text(rel)):
            if item.keep is not None:
                # Inline text on the label line is one GM's prose, not a
                # list item: never judged word for word, never moved or
                # closed here (`vw threads` may take it when asked).
                continue
            inner = _struck(item.text)
            if inner is not None:
                if item.hidden:
                    near_hidden(rel, item)
                else:
                    struck.append((rel, item, inner))
            else:
                holders.setdefault(" ".join(item.text.split()),
                                   []).append((rel, item))

    drop: dict[str, list[th.PcThread]] = {}
    # A hidden shared entry shares nothing with players: a group matching
    # only one is not shared, and is left with a notice.
    entries = th.shared_threads(text(overview)) if overview else []
    shared = {" ".join(t.text.split()) for t in entries if not t.hidden}
    hidden_shared = {" ".join(t.text.split()) for t in entries if t.hidden}
    # `since` reads the current chapter's Wrap-Ups, as `--threads` does;
    # with no current chapter there is no since.
    current, _notes = sc.select_session(files, None)
    chapter = current["chapter"] if current else None
    wrap_ups = sc.wrap_up_threads(files, chapter) if chapter else []
    def stems_of(rels: list[str]) -> str:
        stems = [Path(rel).stem for rel in rels]
        return (" and ".join(stems) if len(stems) < 3
                else ", ".join(stems[:-1]) + " and " + stems[-1])

    for where in holders.values():
        rels = sorted({rel for rel, _t in where})
        thread = where[0][1].text
        name = th.lead(thread)
        # A copy of a thread already shared word for word is a duplicate:
        # it goes, one copy or several.
        flat = " ".join(thread.split())
        already = flat in shared
        if len(rels) < 2 and not already:
            continue
        if not already and flat in hidden_shared:
            left.append(f"{name}\tleft on {stems_of(rels)}: a hidden copy "
                        f"is in the Overview's Open Threads")
            continue
        if any(item.hidden for _r, item in where):
            for rel, item in where:
                if item.hidden:
                    near_hidden(rel, item)
            public = sorted({rel for rel, item in where if not item.hidden})
            if public:
                hidden = sorted({rel for rel, item in where if item.hidden})
                left.append(
                    f"{name}\tleft on {stems_of(public)} as well: the copy "
                    f"on {stems_of(hidden)} is in or next to hidden text, "
                    f"so none moved")
            continue
        if already and overview is not None:
            # The entry comes to involve every holder (a party one stays).
            texts[overview] = th.widen_shared(
                text(overview), thread, [Path(rel).stem for rel in rels])
            for rel, item in where:
                drop.setdefault(rel, []).append(item)
            lines.append(("move", f'"{name}" from {stems_of(rels)}: already '
                          f"in the Campaign Overview's Open Threads"))
            continue
        if overview is None:
            left.append(f"{name}\t{NO_OVERVIEW}; left on each PC's sheet")
            continue
        hits, mark = sc.match_sessions(thread, wrap_ups)
        since = f"Session {min(hits)}" if hits and mark == "=" else None
        stems = [Path(rel).stem for rel in rels]
        try:
            texts[overview] = th.insert_shared(
                text(overview), th.format_shared(thread, since, stems))
        except ValueError:
            left.append(f"{name}\tleft on each PC's sheet: the Campaign "
                        f"Overview has no place outside a GM-only fence for "
                        f"Open Threads")
            continue
        for rel, item in where:
            drop.setdefault(rel, []).append(item)
        lines.append(("move", f'"{name}" from {" and ".join(stems)} to the '
                      f"Campaign Overview's Open Threads"
                      + (f" (since {since})" if since else "")))
    for rel, item, inner in struck:
        name = th.lead(inner)
        if wrapup is None:
            left.append(f'{rel}\tstruck-through thread "{name}" left on '
                        f"the sheet: no Wrap-Up to record it in")
            continue
        try:
            texts[wrapup] = th.append_resolved(
                text(wrapup), th.format_resolved(
                    inner, STRUCK_EVIDENCE, Path(rel).stem))
        except KeyError:
            left.append(f'{rel}\tstruck-through thread "{name}" left on '
                        f"the sheet: the latest Wrap-Up ({wrapup}) has no "
                        f"What Carries Forward to record it in")
            continue
        drop.setdefault(rel, []).append(item)
        lines.append(("close", f'"{name}" (struck through) on '
                      f"{Path(rel).stem} into {wrapup}'s Resolved Threads"))
    for rel, items in drop.items():
        for item in sorted(items, key=lambda t: t.start, reverse=True):
            texts[rel] = th.remove_pc_thread(texts[rel], item)
    changed = {rel: t for rel, t in texts.items()
               if t != _read(vault / rel)}
    return changed, lines, left


def find_shared_threads(vault: Path) -> list[Item]:
    """1.12.3: a thread written word for word on two or more active PCs'
    Open threads moves to the Campaign Overview's Open Threads once, with
    those PCs as `involves` and its first-seen session as `since` when a
    Wrap-Up of the current chapter matches it closely; a PC's word-for-word
    copy of a thread already there just comes off. A thread is the
    whole bullet (see `threads.pc_thread_items`); one in or next to
    hidden text is never touched. A bullet struck through whole is closed
    into the latest Wrap-Up's Resolved Threads. One that cannot be moved
    or closed stays where it is, and the GM is told (and, for a group held
    back by a hidden copy, which public copies stayed). While the site's
    publish tool is too old to show a moved thread on PC pages, nothing
    moves and the stamp waits."""
    old_tool = shared_threads_tool_too_old(vault)
    if old_tool is not None:
        site, why = old_tool
        return [Item("shared-threads-wait", PERSON,
                     [f"{site.as_posix()}\t{why}"], holds_stamp=True)]
    changed, lines, left = _shared_threads_plan(vault)
    items = []
    if changed:
        def apply(_value: str | None) -> list[str]:
            # Worked out again: a note may have changed since the find.
            fresh, done, _left = _shared_threads_plan(vault)
            for rel, text in fresh.items():
                write_text_atomic(vault / rel, text)
            return [f"{verb}d {what}" for verb, what in done]
        items.append(Item("shared-threads", WILL,
                          [f"{verb} {what}" for verb, what in lines], apply))
    if left:
        items.append(Item("shared-threads-left", PERSON, left, notice=True))
    return items


# What the shared-threads check did, by the start of its apply lines
# ("moved", "closed"; see find_shared_threads).
SHARED_THREADS_SAID = (
    ("moved ", "Moved threads that sat word for word on several PC sheets into the Campaign Overview's Open Threads, once each with the PCs they involve (copies of one already there came off)."),
    ("closed ", "Struck-through threads went to the latest Wrap-Up's Resolved Threads."))


# --- D&D PC Background sections -----------------------------------------------

FACTS_LINE = " \u00b7 ".join(f"**{label}:** \u2014" for label in (
    "Age", "Height", "Weight", "Eyes", "Hair", "Skin", "Faith"))


# --- The wrap-up's Source callout -------------------------------------------

GM_OPEN, GM_CLOSE = "<!-- gm-only -->", "<!-- /gm-only -->"


# --- an entity note with no name ----------------------------------------------

# 1.12.193 (#965): the entity templates hold `name: ""`, so a note made by
# hand from one could keep it empty, and a PC sheet had no `name:` at all.
# A note with neither a name nor a `# heading` showed on the run sheet's
# players' screen as "someone". Its `name:` is filled with what the GM's
# screens already call it (vaultlib.fill_name); a note with a name or a
# heading is left alone.


def _nameless_notes(vault: Path) -> tuple[list[tuple[str, str, str]],
                                          list[tuple[str, str]]]:
    """(the nameless entity notes to fill, as (rel, name, where the name
    came from); those left to the GM, as (rel, why): its name may be a
    secret, its frontmatter cannot be edited safely, or it is not UTF-8).
    A note the site's build cannot parse is in neither: its name would
    change nothing until it parses, and `vault-check frontmatter` names it
    (as that check skips it)."""
    fill: list[tuple[str, str, str]] = []
    by_hand: list[tuple[str, str]] = []
    found = [rel for rel, text in vault_files(vault, newline="")
             if nameless(rel, text)]
    if not found:
        return fill, by_hand
    broken, _why = unparseable_files(ask_publish_tool(vault, ["explain", "--all"]))
    broken = broken or {}
    sections = hidden_sections(vault)
    for rel in found:
        if unicodedata.normalize("NFC", rel) in broken:
            continue
        try:
            text = (vault / rel).read_bytes().decode("utf-8")
        except UnicodeDecodeError:
            by_hand.append((rel, NOT_UTF8))
            continue
        except OSError:
            continue
        done = name_fill(rel, text, sections,
                         sections_read=sections is not None)
        if done.new is not None and done.name and done.source:
            fill.append((rel, done.name, done.source))
        else:
            by_hand.append((rel, done.why or UNEDITABLE))
    return fill, by_hand


def find_entity_name(vault: Path) -> list[Item]:
    """1.12.193: every entity note with no name (its `name:` is not a
    non-blank string and no `# heading` names it) gets `name:`: what the
    run sheet's GM screens already call it (vaultlib.fill_name). A place
    goes by its first alias, else a folder note's folder, else its file's
    name; a person, and any other note, by its file's name alone
    (`Roy's_Register.md` is "Roy's Register"). Nothing else in the note
    changes; line endings are kept. Left to the GM, on a Needs-a-person
    row that says why: a note whose name may be a secret (an
    unmasked_name, unseen_as or gm_aliases; or hidden GM text, the vault's
    own hidden sections included, with a `# heading` in it, or with the
    name itself, for a person or an alias fill; or a vault whose own hidden
    sections could not be read), one the line editor cannot edit safely,
    and one that is not UTF-8. A note that cannot be read when the step
    runs is passed over, never stopping it. A second run finds nothing to
    fill."""
    fill, by_hand = _nameless_notes(vault)
    items = []
    sections = hidden_sections(vault) if fill else []
    read = sections is not None

    def apply(_value: str | None) -> list[str]:
        done = []
        for rel, _name, _source in fill:
            path = vault / rel
            try:
                text = _read(path)
            except StepFailed:
                continue        # gone or changed since it was found
            new = (name_fill(rel, text, sections, sections_read=read)
                   if nameless(rel, text) else None)
            if new is None or new.new is None:
                continue        # changed since it was found: left as it is
            write_text_atomic(path, new.new)
            done.append(f'set name: "{new.name}" in {rel}')
        return done

    if fill:
        items.append(Item("entity-name", WILL,
                          [f'set name: "{name}" in {rel} (from {source})'
                           for rel, name, source in fill], apply))
    if by_hand:
        items.append(Item("entity-name", PERSON,
                          [f"{rel}\tthis note has no name, and {why}: name it "
                           f"yourself (add name:), or the run sheet has no "
                           f"name of its own for it"
                           for rel, why in by_hand]))
    return items


# --- the run sheet's one_section setting, retired -------------------------------
# The run sheet is one page (the Stage), with no sections to show one at a time,
# so `vault.run_sheet.one_section` reads nothing. A vault that still writes it
# has the line taken out, so `gma settings` does not warn of it.

ONE_SECTION = "vault.run_sheet.one_section"


def find_run_sheet_one_section_retired(vault: Path) -> list[Item]:
    """`vault.run_sheet.one_section` written in the vault's settings: remove
    it; the other run sheet settings stay. Every pass; not written, nothing."""
    try:
        value, origin = settings_written(vault, ONE_SECTION)
    except SettingsUnavailable as e:
        return [Item("run-sheet-one-section-retired", PERSON,
                     [f"(vault)\tcould not read {ONE_SECTION}, so the retired "
                      f"setting was not looked at: {e}"])]
    if origin != "file" or value is None:
        return []

    def apply(_value: str | None) -> list[str]:
        try:
            settings_unset(vault, [ONE_SECTION])
        except SettingsUnavailable as e:
            raise StepFailed(f"nothing was changed: {e}") from e
        return [f"removed {ONE_SECTION} (the run sheet is one page now)"]

    return [Item("run-sheet-one-section-retired", WILL,
                 [f"remove {ONE_SECTION} (the run sheet is one page now)"],
                 apply)]


# --- GURPS PC sheets: the Points Summary's Unspent row -------------------------

# 1.13.1 (#1013): wrap-up writes End of night's character-point award to the
# Points Summary's Unspent row (`sheet set <PC> cp=+N`), and the GURPS PC
# template now carries it. A sheet made from an older template has none, so
# the award would have no row to land on: it gets `| Unspent | 0 |` under the
# summary's table. A sheet with an Unspent row in any spelling is left alone.
UNSPENT_ROW_RELEASE = "1.13.1"
_TABLE_ROW_RE = re.compile(r"^\s*\|")


def _first_cell(line: str) -> str:
    return re.sub(r"[*_`]", "", line.strip().lstrip("|").split("|", 1)[0]).strip()


def _with_unspent_row(text: str) -> str | None:
    """`text` with an Unspent row after the first table under its Points
    Summary heading, found as the site's `sheet set` writer finds it
    (`awardRow` in tools/publish/lib/sheet-set.js): tables inside code
    fences do not count, and an Unspent row is one whose first cell says
    so. None when it has no such table, or when any table outside a fence
    already has an Unspent row (under any heading: the sheet keeps its
    unspent points somewhere, and a second row would disagree)."""
    lines = text.split("\n")
    fence: str | None = None
    live: list[int] = []            # the lines outside code fences
    for i, ln in enumerate(lines):
        fence, is_fence_line = fence_step(ln, fence)
        if not is_fence_line and fence is None:
            live.append(i)
    rows = [i for i in live if _TABLE_ROW_RE.match(lines[i])]
    if any(re.search(r"unspent", _first_cell(lines[i]), re.IGNORECASE) for i in rows):
        return None
    found = find_section_lines(lines, ["Points Summary"], first=True)
    if not isinstance(found, tuple):
        found = find_section_lines(lines, ["Points"], first=True)
    if not isinstance(found, tuple):
        return None
    start, end = found
    inside = [i for i in rows if start < i < end]
    if not inside:
        return None
    first = inside[0]
    block = [first]
    for i in inside[1:]:
        if i != block[-1] + 1:
            break
        block.append(i)
    if len(block) < 2:              # a header with nothing under it
        return None
    last = block[-1]
    cells = max(2, lines[first].strip().strip("|").count("|") + 1)
    cr = "\r" if lines[last].endswith("\r") else ""
    lines.insert(last + 1, "| Unspent |" + " |" * (cells - 2) + " 0 |" + cr)
    return "\n".join(lines)


def find_gurps_unspent_row(vault: Path) -> list[Item]:
    """1.13.1: each PC sheet (any status) with a Points Summary table and no
    Unspent row gets `| Unspent | 0 |` as the table's last row."""
    found = [rel for rel, text in vault_files(vault, newline="")
             if is_active_pc(rel, extract_frontmatter(text) or {}, frozenset())
             and _with_unspent_row(text) is not None]
    if not found:
        return []

    def apply(_value: str | None) -> list[str]:
        done = []
        for rel in found:
            path = vault / rel
            try:
                new = _with_unspent_row(_read(path))
            except StepFailed:
                continue        # gone or changed since it was found
            if new is None:
                continue
            write_text_atomic(path, new)
            done.append(f"added an Unspent row to the Points Summary in {rel}")
        return done

    return [Item("gurps-unspent-row", WILL,
                 [f"add an Unspent row to the Points Summary in {rel}"
                  for rel in found], apply)]


# --- maps: GM/player halves, map_of, and the place root -------------------------

# 1.14.0: a map note is `type: document` with `doc_type: map`. A GM map names
# the player map it overlays in `player_version`; `keeper_overlay` says its
# picture is a see-through layer; `map_of` names the place a map shows. Three
# steps bring an older vault to that shape, each filling only blanks and
# writing one frontmatter line per field (the rest of the note is untouched).
MAPS_RELEASE = "1.14.0"
GM_SUFFIX_RE = re.compile(r"\s*\(GM\)\s*$", re.I)


class _Note(NamedTuple):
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


def _notes(vault: Path) -> list[_Note]:
    out = []
    for rel, text in vault_files(vault, newline=""):
        if is_record_copy(rel):
            continue
        fm = extract_frontmatter(text) or {}
        out.append(_Note(rel, fm, text))
    return out


def _is_map(note: _Note) -> bool:
    kind = note.fm.get("doc_type")
    return (entity_type(note.fm) == "document" and isinstance(kind, str)
            and kind.strip().casefold() == "map")


def _gm_base(note: _Note) -> str | None:
    """The name a `X (GM)` map pairs under (X), by file name or `name:`."""
    for name in (note.stem, note.name):
        base = GM_SUFFIX_RE.sub("", name)
        if base != name and base.strip():
            return base.strip()
    return None


def _maps(vault: Path) -> tuple[list[_Note], dict[str, str | None]]:
    """The map notes, and for each GM-named one (by path) its partner's
    path when exactly one other map is named X, else None."""
    maps = [n for n in _notes(vault) if _is_map(n)]
    partner: dict[str, str | None] = {}
    for note in maps:
        base = _gm_base(note)
        if base is None:
            continue
        found = [m.rel for m in maps if m.rel != note.rel
                 and _gm_base(m) is None
                 and (normalize(m.stem) == normalize(base)
                      or normalize(m.name) == normalize(base))]
        partner[note.rel] = found[0] if len(found) == 1 else None
    return maps, partner


def _set_lines(vault: Path, wanted: dict[str, list[tuple[str, str]]]
               ) -> list[str]:
    done = []
    for rel, fields in wanted.items():
        said: list[str] = []

        def change(fm: list[str], eol: str) -> None:
            for key, value in fields:
                set_key(fm, key, value, eol)
                said.append(f"{key}: {value}")
        edit_frontmatter(vault / rel, change)
        done.append(f"set {', '.join(said)} in {rel}")
    return done


def _plan_map_player_version(vault: Path) -> dict[str, list[tuple[str, str]]]:
    maps, partner = _maps(vault)
    byrel = {m.rel: m for m in maps}
    plan: dict[str, list[tuple[str, str]]] = {}
    for note in maps:
        fields: list[tuple[str, str]] = []
        has_pv = not effectively_empty(note.fm.get("player_version"))
        pair = partner.get(note.rel)
        if pair and not has_pv:
            fields.append(("player_version", f'"[[{byrel[pair].stem}]]"'))
            has_pv = True
        gm_half = has_pv or note.rel in partner
        if gm_half and effectively_empty(note.fm.get("keeper_overlay")):
            fields.append(("keeper_overlay", "false"))
        if fields:
            plan[note.rel] = fields
    return plan


def find_map_player_version(vault: Path) -> list[Item]:
    """1.14.0: a map named `X (GM)` with no `player_version`, when exactly
    one map `X` exists, gets `player_version: "[[X]]"`. Every GM half (one
    with a `player_version`, or a `(GM)` map with no partner, which stays
    GM-only) that has no `keeper_overlay` gets `keeper_overlay: false`."""
    plan = _plan_map_player_version(vault)
    if not plan:
        return []
    return [Item("map-player-version", WILL,
                 [f"set {', '.join(f'{k}: {v}' for k, v in f)} in {rel}"
                  for rel, f in plan.items()],
                 lambda _v: _set_lines(vault, _plan_map_player_version(vault)))]


def _plan_map_of(vault: Path) -> dict[str, list[tuple[str, str]]]:
    maps, partner = _maps(vault)
    notes = _notes(vault)
    places = [n for n in notes if entity_type(n.fm) == "location"]
    plan: dict[str, list[tuple[str, str]]] = {}
    for note in maps:
        if not effectively_empty(note.fm.get("map_of")):
            continue
        if (not effectively_empty(note.fm.get("player_version"))
                or partner.get(note.rel)):
            continue        # a GM half never gets map_of
        names = note.names()
        linking = [p for p in places if any(
            normalize(link_name(m.group(1))) in names
            for m in LINK_RE.finditer(p.text))]
        if not linking:
            base = normalize(GM_SUFFIX_RE.sub("", note.name))
            linking = [p for p in places if base in p.names()]
        if len(linking) == 1:
            plan[note.rel] = [("map_of", f'"[[{linking[0].stem}]]"')]
    return plan


def find_map_of(vault: Path) -> list[Item]:
    """1.14.0: a player map (or a GM-only one) with a blank `map_of` gets the
    place that shows it: the one Location note that links or embeds the map,
    else the one Location whose name or alias is the map's name (without a
    trailing ` (GM)`). Two or more candidates, or none, leave it blank for
    campaign-qa; a GM half is never given one."""
    plan = _plan_map_of(vault)
    if not plan:
        return []
    return [Item("map-of", WILL,
                 [f"set {k}: {v} in {rel}"
                  for rel, f in plan.items() for k, v in f],
                 lambda _v: _set_lines(vault, _plan_map_of(vault)))]


def find_location_root(vault: Path) -> list[Item]:
    """1.14.0: every `type: location` note with no `parent_location` gets
    `parent_location: "[[<Campaign Overview>]]"`, so places hang from the
    Overview. A parent that is set (even to a missing note) is kept. A vault
    with no Campaign Overview cannot be rooted: a Needs-a-person row."""
    notes = _notes(vault)
    bare = [n for n in notes if entity_type(n.fm) == "location"
            and effectively_empty(n.fm.get("parent_location"))]
    if not bare:
        return []
    top = campaign_overview((n.rel, n.fm) for n in notes)
    if top is None:
        return [Item("location-root", PERSON,
                     [f"{bare[0].rel}\t{len(bare)} place note(s) have no "
                      f"parent_location and the vault has no Campaign "
                      f"Overview note to root them at: make one (type: "
                      f"campaign_overview), then run the update again"])]
    link = f'"[[{posixpath.basename(top).removesuffix(".md")}]]"'

    def apply(_value: str | None) -> list[str]:
        again = [n.rel for n in _notes(vault)
                 if entity_type(n.fm) == "location"
                 and effectively_empty(n.fm.get("parent_location"))]
        return _set_lines(vault, {rel: [("parent_location", link)]
                                  for rel in again})
    return [Item("location-root", WILL,
                 [f"set parent_location: {link} in {n.rel}" for n in bare],
                 apply)]


VAULT_CHECKS: list[Check] = [
    Check("skeleton", None, 3, "the vault skeleton", find_skeleton,
          kind="bookkeeping",
          plain=("Added the folders and setup files your vault was missing; nothing already there was touched.")),
    Check("agent-block", None, 3, "the plugin's block in CLAUDE.md",
          find_agent_block,
          kind="bookkeeping",
          plain=("Wrote the plugin's short instructions for the vault's agent into its CLAUDE.md; nothing outside the block's markers was touched.")),
    Check("templates", None, 3, "templates", find_templates,
          choices=("template:=",),
          kind="bookkeeping",
          plain=("Brought your note templates up to date with the plugin's."),
          ask=("Replaces your template with the plugin's, keeping the values you filled in, so new notes follow the plugin's layout."),
          left=("Kept your own version of the template.")),
    Check("schema-mirror", None, 3, "the schema mirror", find_schema_mirror,
          choices=("schema-mirror",),
          kind="removes",
          plain=("Brought the vault's own copy of the built-in note types up to the plugin's."),
          ask=("Replaces the vault's copy of the built-in note types with the plugin's, so the skills read the same fields you do; your own changes inside those entries go."),
          left=("Kept your own version of the built-in note types.")),
    # An empty Timeline changes what an older publish tool shows, so it waits
    # for the repin: band 4, asks_site.
    Check("timeline-page", None, 4, "the Timeline page", find_timeline_page,
          asks_site=True,
          kind="bookkeeping",
          plain=("Created an empty Timeline page for session events to be written to.")),
    # A rename asks the site's publish tool (what it changes on the site), so
    # it waits for the repin: band 4, asks_site.
    Check("wrapup-filenames", None, 4, "Wrap-Up filenames",
          find_wrapup_filenames, asks_site=True,
          choices=("wrapup-filenames",),
          kind="bookkeeping",
          plain=("Renamed wrap-up notes to the current naming pattern and updated every link to them.")),
    # A moved thread shows on PC pages only from publish tool 1.70.3, so it
    # waits for the repin: band 4, asks_site.
    Check("shared-threads", "1.12.3", 4, "shared threads", find_shared_threads,
          asks_site=True, kind="bookkeeping",
          plain=" ".join(said for _prefix, said in SHARED_THREADS_SAID),
          plain_when=SHARED_THREADS_SAID),
    # Whether the vault has a publish list is the site's publish tool's
    # answer, so it waits for the repin: band 4, asks_site.
    Check("play-records-publish", "1.12.39", 4,
          "play records off the player site", find_play_records_publish,
          asks_site=True, kind="bookkeeping",
          plain=("Marked older Play Notes and Export notes publish: false, so a site with no publish list no longer shows your raw table records to the players.")),
    Check("scaffold-pre-play", "1.12.52", 3,
          "scaffold notes made before play", find_scaffold_pre_play,
          kind="bookkeeping",
          plain=("Marked the adventure brief and world notes the Midwife wrote before play as made before play, so the stale-draft check can date them and the next reconcile promotes them. Until it runs, an old one may show as a stale draft made before play.")),
    Check("adventure-shape", "1.12.70", 3,
          "the adventure brief's adventure_shape field", find_adventure_shape,
          choices=("adventure-shape-word",), kind="bookkeeping",
          plain=("Removed the adventure brief's adventure_shape field, a one-word label that could not say what you chose; the brief's Adventure Shape section keeps the shape in your words."),
          ask=("Removes the adventure brief's one-word adventure_shape field; the brief has no Adventure Shape section written, so the word is not kept anywhere."),
          left=("Kept the adventure_shape line in your brief; nothing reads it.")),
    # The site's publish tool before 1.70.27 hangs the party board on the
    # roster note's page, so the note goes only after the repin: band 4,
    # asks_site.
    Check("pc-roster-retired", "1.12.71", 4, "the PC roster note",
          find_pc_roster_retired, asks_site=True,
          choices=("pc-roster-written",), kind="bookkeeping",
          plain=("Deleted the PC roster note (Player Characters) and turned any links to it into plain words: each PC's player and status are on the PC's own note, which the skills read, and the site makes its party page itself."),
          ask=("Deletes the PC roster note and the text you wrote in it, and turns the links to it into plain words: each PC's player and status are on the PC's own note, which the skills read, and the site makes its party page itself."),
          left=("Kept your PC roster note; the skills no longer read it, and the site no longer hangs the party board on it.")),
    Check("scene-type", "1.12.85", 3, "a scene note's scene_type field",
          find_scene_type, kind="bookkeeping",
          plain=("Removed the scene_type line from your scene notes: nothing read it, and a scene's own words say what it is. Nothing else in the notes changed.")),
    Check("entity-name", "1.12.193", 3, "an entity note with no name",
          find_entity_name, kind="bookkeeping",
          plain=("Gave the person, place and other entity notes that had no name (no name: and no # heading) the name the run sheet already showed you for each: a place its first alias, else its folder's name for an index note, else its file's name; anyone or anything else its file's name, underscores as spaces. The run sheet can now show those notes by name to the players, except a note marked withheld, which still shows only its withheld word. A note whose name may be a secret (a disguise, or hidden GM text that may name it) or that could not be changed safely was left alone: name it yourself. Nothing else in the notes changed.")),
    Check("run-sheet-one-section-retired", None, 2,
          "the run sheet's retired one-section setting",
          find_run_sheet_one_section_retired, kind="bookkeeping",
          plain=("Removed the run sheet's one-section setting (vault.run_sheet.one_section): the run sheet is one page now, so nothing reads it.")),
    Check("gurps-unspent-row", UNSPENT_ROW_RELEASE, 3,
          "a GURPS sheet's Unspent points row", find_gurps_unspent_row,
          kind="bookkeeping",
          plain=("Added an Unspent row (0) to the Points Summary of GURPS character sheets that had none, so the character points a night awards have a row to land on. Nothing else in the sheets changed.")),
    Check("map-player-version", MAPS_RELEASE, 3, "GM maps and their player maps",
          find_map_player_version, kind="bookkeeping",
          plain=("Linked each GM map (named like \"Hold (GM)\") to the player map of the same name, and marked GM maps as full pictures rather than overlays (keeper_overlay: false). A GM map with no matching player map stays GM-only. Nothing else in the notes changed.")),
    Check("map-of", MAPS_RELEASE, 3, "which place a map shows",
          find_map_of, kind="bookkeeping",
          plain=("Filled in map_of on maps whose place was clear: the one place note that links the map, or the one place with the map's name. A map with more than one candidate, or none, was left blank for campaign-qa to raise. GM maps were not given one; they follow their player map.")),
    Check("location-root", MAPS_RELEASE, 3, "places with no parent",
          find_location_root, kind="bookkeeping",
          plain=("Set parent_location on place notes that had none to your Campaign Overview, so every place hangs from the top of the tree. Places that already had a parent were left alone.")),
]
