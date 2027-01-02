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
from typing import Literal

import relink
import threads as th
import update_record
from migrate_core import (CHOICE, PERSON, WILL, Check, Item, StepFailed,
                          edit_frontmatter, plugin_tool, write_text_atomic)
from schema_rules import system_id as _system_id
from schema_rules import TEMPLATE_NAMES, nameless
from template_compare import compare, summary
from vault_check import (PLAY_RECORD_TYPES, WRAP_TYPES, ToolAnswer, ask_publish_tool,
                         publish_list_sets,
                         unparseable_files, wrapup_filename_findings)
from vaultlib import (WRAP_UP_TYPES, find_section_lines, fence_step, StateUnreadable, campaign_overview,
                      delete_key, effectively_empty, opens_a_block, entity_type, extract_frontmatter, is_active_pc, out_of_play,
                      set_key, frontmatter_span, name_fill, NOT_UTF8, UNEDITABLE,
                      hidden_sections,
                      parse_version, plugin_version,
                      read_held, read_stamp, settings,
                      SettingsUnavailable, settings_add, settings_unset, settings_written,
                      vault_files, vault_layout,
                      wrapup_filename)
from maplib import (FILE_NAME_BAD_RE, GM_SUFFIX_RE, VaultNote, documents_folder,
                    gm_base, is_map, link_for, overlay_on, resolve_note_link,
                    vault_notes)
from vaultlib import (ARCHIVE_DIR, LINK_RE, agent_files, is_crew, is_unchecked_source,
                      alias_split, link_aliases, link_lines, normalize,
                      yaml_scalar)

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


# --- scaffold notes made before play -------------------------------------------


# --- the adventure brief's adventure_shape field ------------------------------


# --- a scene note's scene_type field ------------------------------------------


# --- play records off a site with no publish list -----------------------------


# --- The wrap-up's Source callout -------------------------------------------

GM_OPEN, GM_CLOSE = "<!-- gm-only -->", "<!-- /gm-only -->"


# --- an entity note with no name ----------------------------------------------

# 1.12.193 (#965): the entity templates hold `name: ""`, so a note made by
# hand from one could keep it empty, and a PC sheet had no `name:` at all.
# A note with neither a name nor a `# heading` showed on the run sheet's
# players' screen as "someone". Its `name:` is filled with what the GM's
# screens already call it (vaultlib.fill_name); a note with a name or a
# heading is left alone.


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


PREP_CHECKLIST_RELEASE = "1.14.1"
PREP_CHECKLIST_LISTS = ("player_site.hide.sections",)   # one list serves both sites
# Every heading the old readers took for the checklist: its words first, with any emphasis around or between them
# (session_context matched the heading's key, emphasis and spaces aside, by its start).
_OLD_CHECKLIST_RE = re.compile(r"^(#{1,6}[ \t]+[*_`]*)keeper([*_` \t]+)checklist(.*)$",
                               re.IGNORECASE)


def _with_prep_checklist(text: str) -> str | None:
    """`text` with each `Keeper Checklist` heading, at any level (the older
    wrap-up shape has it at `##`), outside code fences, renamed `Prep
    Checklist` at the same level; None when it has none. Only the heading
    line changes: items, ticks and strikes under it, and the line endings,
    stay as they are."""
    lines = text.split("\n")
    fence: str | None = None
    changed = False
    for i, ln in enumerate(lines):
        fence, is_fence_line = fence_step(ln, fence)
        if is_fence_line or fence is not None:
            continue
        m = _OLD_CHECKLIST_RE.match(ln)
        if m:
            lines[i] = f"{m.group(1)}Prep{m.group(2)}Checklist{m.group(3)}"
            changed = True
    return "\n".join(lines) if changed else None


def find_prep_checklist(vault: Path) -> list[Item]:
    """1.14.1 (#1008): a Wrap-Up's `### Keeper Checklist` heading is now
    `### Prep Checklist` (Keeper is a Call of Cthulhu word, and the list is
    the GM's forward tasks on every system). Wrap-Up notes only. A hidden
    sections list of the vault's own that names the old heading gets the new
    one too, first, so a checklist outside a hidden section stays hidden; if
    that cannot be written, no heading is renamed."""
    lists = []
    for name in PREP_CHECKLIST_LISTS:
        try:
            value, origin = settings_written(vault, name)
        except SettingsUnavailable as e:
            return [Item("prep-checklist", PERSON,
                         [f"(vault)\tcould not read {name}, so the Keeper "
                          f"Checklist was not renamed: {e}"],
                         holds_stamp=True)]
        named = {str(v).strip().casefold() for v in value or []
                 if isinstance(v, str)} if origin == "file" else set()
        if "keeper checklist" in named and "prep checklist" not in named:
            lists.append(name)
    found = [rel for rel, text in vault_files(vault, newline="")
             if entity_type(extract_frontmatter(text) or {}) in WRAP_TYPES
             and _with_prep_checklist(text) is not None]
    if not found and not lists:
        return []

    def apply(_value: str | None) -> list[str]:
        done = []
        for name in lists:
            try:
                settings_add(vault, name, ["Prep Checklist"])
            except SettingsUnavailable as e:
                raise StepFailed(f"no heading was renamed: {name} could not "
                                 f"be written: {e}") from e
            done.append(f"added Prep Checklist to {name}, beside Keeper "
                        f"Checklist")
        for rel in found:
            path = vault / rel
            try:
                new = _with_prep_checklist(_read(path))
            except StepFailed:
                continue        # gone or changed since it was found
            if new is None:
                continue
            write_text_atomic(path, new)
            done.append(f"renamed the Keeper Checklist heading to Prep "
                        f"Checklist in {rel}")
        return done

    return [Item("prep-checklist", WILL,
                 [f"add Prep Checklist to {name}, beside Keeper Checklist"
                  for name in lists]
                 + [f"rename the Keeper Checklist heading to Prep Checklist "
                    f"in {rel}" for rel in found], apply)]


# --- maps: GM/player halves, map_of, and the place root -------------------------

# 1.14.0: a map note is `type: document` with `doc_type: map`. A GM map names
# the player map it overlays in `player_version`; `keeper_overlay` says its
# picture is a see-through layer; `map_of` names the place a map shows. Three
# steps bring an older vault to that shape, each filling only blanks and
# writing one frontmatter line per field (the rest of the note is untouched).
MAPS_RELEASE = "1.14.0"
def _maps(vault: Path) -> tuple[list[VaultNote], dict[str, str | None]]:
    """The map notes, and for each GM-named one (by path) its partner's
    path when exactly one other map is named X, else None."""
    maps = [n for n in vault_notes(vault) if is_map(n)]
    partner: dict[str, str | None] = {}
    for note in maps:
        base = gm_base(note)
        if base is None:
            continue
        # a Keeper map itself (an overlay, or one with its own player map)
        # is never a player map
        found = [m.rel for m in maps if m.rel != note.rel
                 and gm_base(m) is None
                 and not overlay_on(m.fm.get("keeper_overlay"))
                 and effectively_empty(m.fm.get("player_version"))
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
    notes = vault_notes(vault)
    plan: dict[str, list[tuple[str, str]]] = {}
    for note in maps:
        fields: list[tuple[str, str]] = []
        has_pv = not effectively_empty(note.fm.get("player_version"))
        pair = partner.get(note.rel)
        if pair and not has_pv:
            fields.append(("player_version", link_for(byrel[pair], notes)))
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
    notes = vault_notes(vault)
    places = [n for n in notes if entity_type(n.fm) == "location"]
    plan: dict[str, list[tuple[str, str]]] = {}
    for note in maps:
        if not effectively_empty(note.fm.get("map_of")):
            continue
        if (not effectively_empty(note.fm.get("player_version"))
                or partner.get(note.rel)):
            continue        # a GM half never gets map_of
        # a link counts when it opens this map alone, read as the vault
        # reads it (a folder in the link is kept; an ambiguous one is none)
        linking = [p for p in places if any(
            resolve_note_link(m.group(1), notes) == [note]
            for m in LINK_RE.finditer(p.text))]
        if not linking:
            base = normalize(GM_SUFFIX_RE.sub("", note.name))
            linking = [p for p in places if base in p.names()]
        if len(linking) == 1:
            plan[note.rel] = [("map_of", link_for(linking[0], notes))]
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
    notes = vault_notes(vault)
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
                      f"campaign_overview), then run the update again"],
                     # past the stamp the release gate would never look again
                     holds_stamp=True)]
    link = link_for(next(n for n in notes if n.rel == top), notes)

    def apply(_value: str | None) -> list[str]:
        again = [n.rel for n in vault_notes(vault)
                 if entity_type(n.fm) == "location"
                 and effectively_empty(n.fm.get("parent_location"))]
        return _set_lines(vault, {rel: [("parent_location", link)]
                                  for rel in again})
    return [Item("location-root", WILL,
                 [f"set parent_location: {link} in {n.rel}" for n in bare],
                 apply)]


# --- the run sheet's map setting, turned into a map note ------------------------

# 1.14.0: Map mode opens the map Document whose `map_of` is the Campaign
# Overview, so `vault.run_sheet.map` (a players' and a GM's HTML file) is
# retired. Its files become a note pair in the vault's Documents folder, the
# notes pointing at the files where they are (never copied), and the setting
# is taken out. A vault with a publish list gets the player half added to it
# (the setting meant "players see this"); the GM half never.
RUN_SHEET_MAP = "vault.run_sheet.map"
RUN_SHEET_MAP_KEYS = ("players", "gm", "label")


def _written_text(vault: Path, key: str) -> tuple[bool, str | None]:
    """Whether the file writes the key, and its text (None when blank)."""
    value, origin = settings_written(vault, f"{RUN_SHEET_MAP}.{key}")
    if origin != "file":
        return False, None
    if not isinstance(value, str) or not value.strip():
        return True, None
    return True, value.strip()


def find_run_sheet_map_setting(vault: Path) -> list[Item]:
    """1.14.0: `vault.run_sheet.map` written in the vault's settings becomes
    a player map note `<label>.md` (`portrait` the `players` file, `map_of`
    the Campaign Overview) and, when `gm` names another file, `<label>
    (GM).md` (`player_version`, `keeper_overlay: false`, `portrait`, `map_of`)
    in the folder the vault files Documents in; the setting is then removed
    once every write (the publish list too) went through. No Campaign
    Overview, or a note already named so: a Needs-a-person row, nothing
    written."""
    name = "run-sheet-map-to-note"
    try:
        read = {k: _written_text(vault, k) for k in RUN_SHEET_MAP_KEYS}
    except SettingsUnavailable as e:
        return [Item(name, PERSON,
                     [f"(vault)\tcould not read {RUN_SHEET_MAP}, so the old "
                      f"run sheet map was not looked at: {e}"],
                     # a stamp now would skip this conversion for good
                     holds_stamp=True)]
    present = [k for k in RUN_SHEET_MAP_KEYS if read[k][0]]
    if not present:
        return []
    written = {k: read[k][1] for k in RUN_SHEET_MAP_KEYS}
    players, gm = written["players"], written["gm"]
    label = FILE_NAME_BAD_RE.sub(" ", written["label"] or "Map").strip() \
        or "Map"
    if gm == players:
        gm = None

    def vault_path(path: str | None) -> str | None:
        # the setting named a path from the vault's root; a map note's bare
        # file name is looked up in the pictures folder, so a root file is
        # written `./name`
        if path is None or "/" in path.replace("\\", "/"):
            return path
        return f"./{path}"
    players, gm = vault_path(players), vault_path(gm)
    halves = [(f"{label}.md", players)] if players else []
    if players and gm:
        halves.append((f"{label} (GM).md", gm))

    def unset(done: list[str] | None = None) -> str:
        try:
            settings_unset(vault, [f"{RUN_SHEET_MAP}.{k}" for k in present])
        except SettingsUnavailable as e:
            made = "; ".join(done or []) or "nothing was changed"
            raise StepFailed(f"{made}; but {RUN_SHEET_MAP} could not be "
                             f"removed ({e}): run the update again") from e
        return f"removed {RUN_SHEET_MAP} (the campaign map is a note now)"

    if not halves:      # a GM file with no players' file never showed
        return [Item(name, WILL, [f"remove {RUN_SHEET_MAP} (it named no "
                                  f"players' map, so it showed nothing)"],
                     lambda _v: [unset()])]
    if players and gm:
        # map pages are looked up by file name: two files named alike open
        # neither, so the setting stays until one is renamed
        names = [unicodedata.normalize("NFC", p.replace("\\", "/")
                                       .rsplit("/", 1)[-1])
                 for p in (players, gm)]
        if names[0] == names[1]:
            return [Item(name, PERSON,
                         [f"(vault)\t{RUN_SHEET_MAP} names two map pages "
                          f"with one file name, {names[0]} ({players} and "
                          f"{gm}): rename one of the files, change the "
                          f"setting to match, then run the update again"],
                         holds_stamp=True)]
    notes = vault_notes(vault)
    top = campaign_overview((n.rel, n.fm) for n in notes)
    if top is None:
        return [Item(name, PERSON,
                     [f"(vault)\t{RUN_SHEET_MAP} names a map, but the vault "
                      f"has no Campaign Overview note to hang it from: make "
                      f"one (type: campaign_overview), then run the update "
                      f"again"], holds_stamp=True)]
    overview_note = next(n for n in notes if n.rel == top)
    overview = link_for(overview_note, notes)

    def ours(n: VaultNote, path: str) -> bool:
        # a note an earlier run of this update wrote: its map_of names the
        # Overview and its portrait is the setting's file (a run that stopped
        # before the setting went, so the re-run finishes rather than asks)
        m = LINK_RE.search(str(n.fm.get("map_of") or ""))
        return (m is not None and resolve_note_link(m.group(1), notes) == [overview_note]
                and str(n.fm.get("portrait") or "").strip() == path)

    taken = {n.stem.casefold(): n for n in notes}
    have: dict[str, str] = {}   # file -> rel of a note an earlier run made
    for file, path in halves:
        stem = file.removesuffix(".md")
        hit = taken.get(stem.casefold())
        if hit is None:
            continue
        if hit.stem == stem and ours(hit, path):
            have[file] = hit.rel
            continue
        return [Item(name, PERSON,
                     [f"{hit.rel}\t{RUN_SHEET_MAP} names "
                      f"a map called \"{stem}\", but a note has that "
                      f"name already: rename one of them, then run the "
                      f"update again"], holds_stamp=True)]
    folder = documents_folder(notes)
    rels = [have.get(file) or f"{folder}{file}" for file, _p in halves]
    lines = [f"create {rel} (portrait: {path})"
             for rel, (file, path) in zip(rels, halves) if file not in have]
    lines.append(f"remove {RUN_SHEET_MAP} (the campaign map is a note now)")

    def apply(_value: str | None) -> list[str]:
        player_rel = rels[0]
        stem = halves[0][0].removesuffix(".md")
        wanted: dict[str, list[tuple[str, str]]] = {
            player_rel: [("name", yaml_scalar(stem)),
                         ("map_of", overview),
                         ("portrait", yaml_scalar(halves[0][1]))]}
        if len(halves) == 2:
            wanted[rels[1]] = [
                ("name", yaml_scalar(f"{stem} (GM)")),
                ("player_version", yaml_scalar(f"[[{stem}]]")),
                ("keeper_overlay", "false"),
                ("map_of", overview),
                ("portrait", yaml_scalar(halves[1][1]))]
        done: list[str] = []
        # an earlier run's notes are kept as they are
        wanted = {rel: f for rel, f in wanted.items()
                  if rel not in have.values()}
        # each note is written whole in one go, so a failed write leaves
        # no half-made note for the next run to stumble on
        for rel, fields in wanted.items():
            target = vault / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            write_text_atomic(
                target, "---\ntype: document\ndoc_type: map\n"
                # the players' half was already shown to them; the GM's
                # half is kept off a player site as every new map note is
                + ("canon_status: AUTHORITATIVE\n" if rel == player_rel
                   else "canon_status: DRAFT\n")
                + "".join(f"{k}: {val}\n" for k, val in fields)
                + "---\n\n")
            done.append(f"created {rel} ("
                        + ", ".join(f"{k}: {val}" for k, val in fields) + ")")
        listed, list_answer = publish_list_sets(vault)
        if listed is None and list_answer.why:
            made = "; ".join(done) or "the map notes were already there"
            raise StepFailed(
                f"{made}; but the publish list could not be read "
                f"({list_answer.why}), so {RUN_SHEET_MAP} was kept: run the "
                f"update again")
        if listed is not None and player_rel not in listed.get(
                "publishing", set()):
            answer: ToolAnswer = ask_publish_tool(
                vault, ["manifest", "apply", "--publish", player_rel],
                site_optional=True)
            if answer.data is None or answer.why:
                # the setting stays, so the next run tries the list again
                made = "; ".join(done) or "the map notes were already there"
                raise StepFailed(
                    f"{made}; but {player_rel} could not be put on the "
                    f"publish list ({answer.why or 'no answer'}), so "
                    f"{RUN_SHEET_MAP} was kept: run the update again")
            done.append(f"put {player_rel} on the publish list")
        done.append(unset(done))
        return done
    return [Item(name, WILL, lines, apply)]


# --- Blades sheets: scoundrel and crew notes in the live sheets' shapes ---------

# 1.14.4 (#1064): the Blades scoundrel and crew sheets read a note's body, and
# the templates now write the shapes they read (docs/file-format-standards.md
# §11). A note made from an older template is brought to them here, keeping
# everything the GM wrote: a project row or upgrade line that cannot be read
# is kept as written and reported (a notice), never dropped.
#
# A scoundrel (`type: pc` with a `**Playbook:**` line) gains `**Healing:** 0 /
# 4` under its Harm table and the three attribute XP lines at 0 / 6 under its
# XP; a Long-Term Projects row reads as size and filled (`/8` is size 8, `3/8`
# with no Progress is 8 and 3).
#
# A crew (a `**Crew Type:**` line: the marker for this step only, afterwards
# `sheet_kind: crew` is) is marked `sheet_kind: crew`; `## Turf Claims` becomes
# `## Claims` (`| Claim | Where |`, cells kept); the Contacts table's `NPC`
# column becomes `Contact`; the upgrade prose, the Quality and Training tables
# and the Stat Sheet's Vaults row fold into one `## Crew Upgrades` list
# (`- Name`, `- Name (n of m)`, `- Lair: …`, `- Quality: …`, `- Training: …`)
# read against the crew data the publish tool ships; a `**Crew XP:** 0 / 8`
# line and an empty `## Faction Status` table are added when missing. Prison
# Claims is left alone.
FITD_SHEETS_RELEASE = "1.14.4"
_FITD_HEADING_RE = re.compile(r"^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$")
_FITD_LABEL_RE = re.compile(r"^\s*\*\*([^*]+?):\*\*\s*(.*)$")
_CREW_TYPE_RE = re.compile(r"^\s*\*\*Crew Type:\*\*\s*(.*?)\s*$", re.IGNORECASE)
_PLAYBOOK_RE = re.compile(r"^\s*\*\*Playbook:\*\*", re.IGNORECASE)
_SEPARATOR_RE = re.compile(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$")
_COUNT_RE = re.compile(r"^(.*?)\s*(?:\(\s*(\d+)\s*(?:of|/)\s*(\d+)\s*\)|(\d+)\s*/\s*(\d+)|[x×]\s*(\d+))\s*$",
                       re.IGNORECASE)
_YES = {"yes", "y", "true", "x", "✓", "✔", "1", "trained"}
_NO = {"", "no", "n", "false", "0", "-", "—", "–"}
_UPGRADE_LABELS = {"type-specific", "standard", "lair upgrades", "quality by category",
                   "quality", "training", "upgrades", "lair"}
PROJECT_SIZE_RE = re.compile(r"^/\s*(\d+)$")


def _fitd_data() -> tuple[dict, dict] | None:
    """The crew types and common lists the publish tool ships
    (tools/publish/lib/templates/fitd/data/), the one source; None when this
    install has no tool beside it."""
    import vaultlib
    tool = vaultlib.PUBLISH_TOOL
    if tool is None:
        return None
    folder = tool.resolve().parent.parent / "lib" / "templates" / "fitd" / "data"
    try:
        crews = json.loads((folder / "crews.json").read_text(encoding="utf-8"))
        common = json.loads((folder / "common.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return crews, common


def _fitd_headings(lines: list[str], start: int = 0) -> list[tuple[int, int, str]]:
    """(index, level, title) of each heading from `start` on, outside fences."""
    out = []
    fence: str | None = None
    for i in range(start, len(lines)):
        fence, is_fence_line = fence_step(lines[i], fence)
        if is_fence_line or fence is not None:
            continue
        m = _FITD_HEADING_RE.match(lines[i])
        if m:
            out.append((i, len(m.group(1)), m.group(2).strip()))
    return out


class _Note:
    """A note cut into its top part and its `##` sections, each a
    [title, lines] pair whose lines start with the heading line."""

    def __init__(self, text: str):
        lines = text.split("\n")
        close, _err = frontmatter_span(lines)
        heads = [h for h in _fitd_headings(lines, max(close + 1, 0)) if h[1] <= 2]
        first = heads[0][0] if heads else len(lines)
        self.top = lines[:first]
        self.sections: list[list] = []
        for n, (i, level, title) in enumerate(heads):
            end = heads[n + 1][0] if n + 1 < len(heads) else len(lines)
            self.sections.append([title if level == 2 else None, lines[i:end]])
        self.close = close

    def text(self) -> str:
        return "\n".join(self.top + [ln for _t, sec in self.sections for ln in sec])

    def find(self, title: str) -> int | None:
        want = title.casefold()
        return next((n for n, (t, _s) in enumerate(self.sections)
                     if t is not None and t.casefold() == want), None)

    def body(self, n: int) -> list[str]:
        return self.sections[n][1][1:]

    def insert(self, before: tuple[str, ...], lines: list[str]) -> None:
        """Add a section before the first of `before` there is, else last."""
        at = next((n for t in before if (n := self.find(t)) is not None), None)
        if at is None:
            last = self.sections[-1][1] if self.sections else self.top
            if not last or last[-1] != "":
                last.append("")         # a blank line before the new heading
            self.sections.append([lines[0][3:], lines])
        else:
            self.sections.insert(at, [lines[0][3:], lines])


# A table row's cell boundaries: every `|` but an escaped one (`[[Note\\|Alias]]` is one cell).
_CELL_SPLIT_RE = re.compile(r"(?<!\\)\|")


def _cells(line: str) -> list[str]:
    parts = _CELL_SPLIT_RE.split(line.strip())
    if parts and parts[0] == "":
        parts = parts[1:]
    if parts and parts[-1] == "":
        parts = parts[:-1]
    return [p.strip() for p in parts]


def _set_cell(line: str, k: int, value: str) -> str:
    """`line` with its k-th cell's words replaced, the cell's own padding kept."""
    parts = _CELL_SPLIT_RE.split(line)
    off = 1 if parts[0].strip() == "" else 0
    m = re.match(r"^(\s*)(.*?)(\s*)$", parts[k + off])
    assert m is not None
    parts[k + off] = (f"{m.group(1)}{value}{m.group(3)}" if m.group(2)
                      else f" {value} ")
    return "|".join(parts)


def _untabled(text: str) -> str:
    """A table cell's words for a list item: an aliased link's escaped pipe
    (needed only inside a table) unescaped, so the link still works."""
    return re.sub(r"\[\[([^\]]*?)\\\|", r"[[\1|", text)


def _content_end(lines: list[str], start: int, end: int) -> int:
    """The last line in lines[start:end] that is not blank."""
    j = end - 1
    while j > start and not lines[j].strip():
        j -= 1
    return j


def _subsection(lines: list[str], title: str) -> tuple[int, int] | None:
    heads = _fitd_headings(lines)
    for n, (i, level, t) in enumerate(heads):
        if level == 3 and t.casefold() == title.casefold():
            end = next((j for j, lv, _t in heads[n + 1:] if lv <= 3), len(lines))
            return i, end
    return None


def _has_label(lines: list[str], label: str) -> bool:
    want = label.casefold()
    return any((m := _FITD_LABEL_RE.match(ln)) and m.group(1).strip().casefold() == want
               for ln in lines)


def _add_after(lines: list[str], span: tuple[int, int], new: list[str]) -> None:
    at = _content_end(lines, *span) + 1
    block: list[str] = []
    for ln in new:
        block += ["", ln]
    lines[at:at] = block


def _scoundrel(note: _Note, changes: list[str], kept: list[str], rel: str) -> None:
    n = note.find("Stat Sheet")
    if n is not None:
        lines = note.sections[n][1]
        harm = _subsection(lines, "Harm")
        if harm and not _has_label(lines, "Healing"):
            _add_after(lines, harm, ["**Healing:** 0 / 4"])
            changes.append("add a Healing clock (0 / 4) under Harm")
        xp = _subsection(lines, "XP")
        missing = [a for a in ("Insight", "Prowess", "Resolve") if not _has_label(lines, f"{a} XP")]
        if xp and missing:
            _add_after(lines, xp, [f"**{a} XP:** 0 / 6" for a in missing])
            changes.append(f"add {', '.join(missing)} XP (0 / 6) under XP")
    n = note.find("Long-Term Projects")
    if n is None:
        return
    lines = note.sections[n][1]
    clock = progress = None
    fixed = 0
    for i, ln in enumerate(lines):
        if not ln.strip().startswith("|"):
            clock = progress = None         # the table ended
            continue
        cells = _cells(ln)
        low = [c.casefold() for c in cells]
        if "clock" in low:
            clock, progress = low.index("clock"), (low.index("progress") if "progress" in low else None)
            continue
        if clock is None or _SEPARATOR_RE.match(ln) or clock >= len(cells):
            continue
        size_cell = cells[clock]
        fill = cells[progress] if progress is not None and progress < len(cells) else ""
        if not size_cell and not any(cells):
            continue
        size: str | None = None
        filled: str | None = None
        if (m := PROJECT_SIZE_RE.match(size_cell)):
            size = m.group(1)
        elif re.fullmatch(r"\d+", size_cell):
            size = size_cell
        elif (m := re.fullmatch(r"(\d+)\s*/\s*(\d+)", size_cell)):
            size, filled = m.group(2), m.group(1)
            if fill and fill != filled:
                size = None
        # `3/8` with no Progress column has nowhere to put the 3: kept as written
        if (size is None or int(size) <= 0 or not (fill == "" or fill.isdigit())
                or (filled is not None and progress is None)):
            kept.append(f"{rel}\tkept the Long-Term Projects row \"{ln.strip()}\" as written: "
                        f"its clock \"{size_cell}\" is not a size such as 8, with the segments "
                        f"filled under Progress; the sheet shows it as text")
            continue
        new = ln if size_cell == size else _set_cell(ln, clock, size)
        if filled is not None and not fill and progress is not None:
            new = _set_cell(new, progress, filled)
        if new != ln:
            lines[i] = new
            fixed += 1
    if fixed:
        changes.append(f"read {fixed} Long-Term Projects row(s) as size and filled")


def _split_items(text: str) -> list[str]:
    """Comma- or semicolon-separated items, never cut inside brackets."""
    out, depth, cur = [], 0, ""
    for ch in text:
        depth += {"(": 1, ")": -1}.get(ch, 0)
        if ch in ",;" and depth <= 0:
            out.append(cur)
            cur = ""
        else:
            cur += ch
    out.append(cur)
    return [s.strip() for s in out if s.strip()]


class _Upgrades:
    """The crew's upgrades, read from its old sections into the one list."""

    def __init__(self, crew_type: dict | None, crews: dict, common: dict):
        self.types = crew_type["upgrades"] if crew_type else []
        lairs: dict[str, dict] = {}
        for t in ([crew_type] if crew_type else list(crews.values())):
            for entry in t["lair"]:
                lairs.setdefault(entry["name"].casefold(), entry)
        self.lairs = list(lairs.values())
        self.quality = list(common["quality"])
        self.training = list(common["training"])
        self.mastery = int(common["mastery"]["boxes"])
        self.held: dict[tuple[str, str], int] = {}
        self.boxes: dict[tuple[str, str], int] = {}
        self.unread: list[str] = []
        self.verbatim: list[str] = []   # blockquotes, subheadings and their prose, kept as written
        self.over: list[str] = []

    def add(self, key: tuple[str, str], boxes: int, n: int) -> None:
        if n <= 0:
            return
        if n > boxes:
            self.over.append(f"{key[1]} ({n} of {boxes})")
            n = boxes
        self.held[key] = max(self.held.get(key, 0), n)
        self.boxes[key] = boxes

    def match(self, text: str) -> tuple[tuple[str, str], int, int] | None:
        """(key, boxes, boxes held) for an upgrade this text names; None
        when it names none. Changes nothing."""
        raw = text.strip()
        name, n = raw, None
        if (m := _COUNT_RE.match(raw)) and m.group(1):
            name = m.group(1)
            n = int(m.group(2) or m.group(4) or m.group(6))
        bare = re.sub(r"\s*\([^()]*\)\s*$", "", name).strip()
        for word in (name, bare):
            if (hit := self._known(word, n)) is not None:
                return hit
        return None

    def line(self, text: str) -> None:
        """One line of the old prose: split at its commas only when every
        part names an upgrade; any other line is kept whole, unread."""
        raw = text.strip()
        if not raw or re.fullmatch(r"\{.*\}", raw):
            return
        parts = _split_items(raw)
        hits = [self.match(p) for p in parts]
        if len(parts) > 1 and all(hits):
            for hit in hits:
                assert hit is not None
                self.add(*hit)
            return
        if (one := self.match(raw)) is not None:
            self.add(*one)
            return
        self.unread.append(raw)

    def _known(self, word: str, n: int | None) -> tuple[tuple[str, str], int, int] | None:
        w = word.strip().casefold()
        kind = None
        for prefix in ("lair", "quality", "training"):
            if w.startswith(prefix + ":"):
                kind, w = prefix, w[len(prefix) + 1:].strip()
        for suffix in ("quality", "training"):
            if kind is None and w.endswith(" " + suffix):
                kind, w = suffix, w[: -len(suffix) - 1].strip()
        if kind in (None,):
            for u in self.types:
                if u["name"].casefold() == w:
                    return ("type", u["name"]), int(u["boxes"]), n or 1
            if w == "mastery":
                return ("mastery", "Mastery"), self.mastery, n or 1
        if kind in (None, "lair"):
            for entry in self.lairs:
                if entry["name"].casefold() == w:
                    return ("lair", entry["name"]), int(entry["boxes"]), n or 1
        if kind in (None, "quality"):
            for q in self.quality:
                if q.casefold() == w:
                    return ("quality", q), 1, n or 1
        if kind in (None, "training"):
            for t in self.training:
                if t.casefold() == w:
                    return ("training", t), 1, n or 1
        return None

    def lines(self) -> list[str]:
        out = []
        order = ([("type", u["name"]) for u in self.types] + [("lair", e["name"]) for e in self.lairs]
                 + [("quality", q) for q in self.quality] + [("training", t) for t in self.training]
                 + [("mastery", "Mastery")])
        prefix = {"type": "", "mastery": "", "lair": "Lair: ", "quality": "Quality: ", "training": "Training: "}
        for key in order:
            if key in self.held:
                n, boxes = self.held[key], self.boxes[key]
                out.append(f"- {prefix[key[0]]}{key[1]}" + (f" ({n} of {boxes})" if boxes > 1 else ""))
        out += [f"- {u}" for u in self.unread]
        kept = list(self.verbatim)
        while kept and not kept[-1].strip():
            kept.pop()
        return out + ([""] if out and kept else []) + kept


def _read_upgrades(up: _Upgrades, lines: list[str]) -> None:
    table: str | None = None
    under_heading = False
    for ln in lines:
        s = ln.strip()
        if _FITD_HEADING_RE.match(s):
            under_heading = True        # a subheading: it and its prose stay as written
        if under_heading or s.startswith(">"):
            if s or up.verbatim:
                up.verbatim.append(ln)
            continue
        if not s or re.fullmatch(r"\{.*\}", s):
            table = None
            continue
        if s.startswith("|"):
            if _SEPARATOR_RE.match(s):
                continue
            cells = _cells(s)
            head = [c.casefold() for c in cells]
            if len(head) >= 2 and head[1] in ("quality", "trained"):
                table = head[1]
                continue
            if table is None or len(cells) < 2:
                if any(cells):
                    up.unread.append(_untabled(" | ".join(cells)))
                continue
            name, value = cells[0], cells[1].strip()
            kind = "quality" if table == "quality" else "training"
            names = up.quality if kind == "quality" else up.training
            canon = next((x for x in names if x.casefold() == name.casefold()), None)
            v = value.casefold()
            if canon and kind == "quality" and re.fullmatch(r"\d+", v):
                up.add(("quality", canon), 1, int(v))
            elif canon and kind == "training" and v in _YES:
                up.add(("training", canon), 1, 1)
            elif canon and kind == "training" and v in _NO:
                pass
            elif value or name:
                up.unread.append(_untabled(f"{name} {kind}: {value}".strip()))
            continue
        table = None
        m = _FITD_LABEL_RE.match(s)
        if m and m.group(1).strip().casefold() in _UPGRADE_LABELS:
            s = m.group(2).strip()
            if not s:
                continue
        up.line(re.sub(r"^[-*+]\s+(\[[ xX]\]\s+)?", "", s))


def _crew(note: _Note, changes: list[str], kept: list[str], rel: str,
          data: tuple[dict, dict] | None, fm: dict) -> bool:
    """Bring a crew note to the new shape; False when the crew data could not
    be read and the upgrades needed it (nothing is then changed)."""
    if not is_crew(fm):
        top = note.top
        at = next((i for i in range(1, max(note.close, 1))
                   if re.match(r"^sheet_kind\s*:", top[i])), None)
        if at is not None:
            top[at] = "sheet_kind: crew"
        else:
            at = next((i for i in range(1, max(note.close, 1)) if re.match(r"^type\s*:", top[i])), 0)
            top.insert(at + 1, "sheet_kind: crew")
        changes.append("mark it a crew (sheet_kind: crew)")
    vaults = 0
    vault_text = None
    n = note.find("Stat Sheet")
    if n is not None:
        lines = note.sections[n][1]
        for i, ln in enumerate(lines):
            if ln.strip().startswith("|") and _cells(ln)[:1] and _cells(ln)[0].casefold() == "vaults":
                value = (_cells(ln) + [""])[1]
                if re.fullmatch(r"\d+", value):
                    vaults = int(value)
                elif value:
                    vault_text = value
                del lines[i]
                changes.append("move the Stat Sheet's Vaults row into Crew Upgrades")
                break
        if not _has_label(lines, "Crew XP"):
            _add_after(lines, (0, len(lines)), ["**Crew XP:** 0 / 8"])
            changes.append("add Crew XP (0 / 8)")
    n = note.find("Turf Claims")
    if n is not None:
        lines = note.sections[n][1]
        lines[0] = re.sub(r"Turf Claims", "Claims", lines[0], count=1, flags=re.IGNORECASE)
        note.sections[n][0] = "Claims"
        for i, ln in enumerate(lines):
            if ln.strip().startswith("|"):
                cells = [c.casefold() for c in _cells(ln)]
                if len(cells) >= 2 and cells[1] == "benefit":
                    lines[i] = _set_cell(ln, 1, "Where")
                break
        changes.append("rename Turf Claims to Claims (Claim | Where)")
    n = note.find("Contacts")
    if n is not None:
        lines = note.sections[n][1]
        for i, ln in enumerate(lines):
            if ln.strip().startswith("|"):
                if _cells(ln)[:1] and _cells(ln)[0].casefold() == "npc":
                    lines[i] = _set_cell(ln, 0, "Contact")
                    changes.append("rename the Contacts table's NPC column Contact")
                break
    up_n, lq_n, tr_n = note.find("Crew Upgrades"), note.find("Lair & Quality"), note.find("Training")
    up_body = note.body(up_n) if up_n is not None else []
    old = (lq_n is not None or tr_n is not None or vaults > 0 or vault_text is not None
           or any((m := _FITD_LABEL_RE.match(ln)) and m.group(1).strip().casefold() in _UPGRADE_LABELS
                  for ln in up_body))
    if old:
        if data is None:
            return False
        crews, common = data
        found = [m for ln in note.top + [x for _t, sec in note.sections for x in sec]
                 if (m := _CREW_TYPE_RE.match(ln))]
        word = found[0].group(1).strip().casefold() if found else ""
        crew_type = next((c for k, c in crews.items()
                          if word in (k.casefold(), c["name"].casefold())), None)
        up = _Upgrades(crew_type, crews, common)
        for k in (up_n, lq_n, tr_n):
            if k is not None:
                _read_upgrades(up, note.body(k))
        if vaults:
            up.add(("lair", "Vault"), 2, vaults)
        if vault_text is not None:
            up.unread.append(f"Vaults: {vault_text}")
        listed = ["## Crew Upgrades", ""] + up.lines() + ([""] if up.lines() else [])
        firsts = [k for k in (up_n, lq_n, tr_n) if k is not None]
        if firsts:
            note.sections[min(firsts)] = ["Crew Upgrades", listed]
            for k in sorted((k for k in firsts if k != min(firsts)), reverse=True):
                del note.sections[k]
        else:
            note.insert(("Faction Status", "Contacts", "Prison Claims", "Notes", "GM Notes"), listed)
        changes.append("fold the crew's upgrades, quality, training and vaults into one Crew Upgrades list")
        for u in up.unread:
            kept.append(f"{rel}\tkept the upgrade line \"{u}\" in Crew Upgrades as written: "
                        f"it names no upgrade of this crew type")
        for v in (x.strip() for x in up.verbatim if x.strip()):
            kept.append(f"{rel}\tkept \"{v}\" as written under the Crew Upgrades list")
        for o in up.over:
            kept.append(f"{rel}\tCrew Upgrades: {o} had more boxes marked than the sheet has; "
                        f"all of them are marked")
    if note.find("Faction Status") is None:
        note.insert(("Contacts", "Prison Claims", "Notes", "GM Notes"),
                    ["## Faction Status", "", "| Faction | Status |", "|---------|--------|", "| | |", ""])
        changes.append("add an empty Faction Status table")
    return True


def _fitd_shape(rel: str, text: str, data: tuple[dict, dict] | None
                ) -> tuple[str | None, list[str], list[str], bool]:
    """(new text or None, what changes, what is kept as written, data was
    missing) for one note."""
    fm = extract_frontmatter(text) or {}
    # the note's own line ending, by most of its lines; a note that needs no change is never rewritten for it
    eol = "\r\n" if text.count("\r\n") * 2 > text.count("\n") else "\n"
    note = _Note(text.replace("\r\n", "\n"))
    body = [ln for _t, sec in note.sections for ln in sec]
    changes: list[str] = []
    kept: list[str] = []
    if is_crew(fm) or any(_CREW_TYPE_RE.match(ln) for ln in body):
        if not _crew(note, changes, kept, rel, data, fm):
            return None, [], [], True
    elif any(_PLAYBOOK_RE.match(ln) for ln in body):
        _scoundrel(note, changes, kept, rel)
    else:
        return None, [], [], False
    new = note.text().replace("\n", eol)
    return (new if changes and new != text else None), changes, kept, False


def _fitd_notes(vault: Path) -> list[tuple[str, str]]:
    return [(rel, text) for rel, text in vault_files(vault, newline="")
            if entity_type(extract_frontmatter(text) or {}) == "pc"
            and not rel.endswith("_Story.md") and not is_unchecked_source(rel)
            and not Path(rel).name.startswith("_Template_")]


def find_fitd_sheets(vault: Path) -> list[Item]:
    """1.14.4: Blades scoundrel and crew notes take the shapes the live
    sheets read (see above). One Will-do item for every note that changes; a
    notice for what is kept as written."""
    data = _fitd_data()
    found: list[str] = []
    lines: list[str] = []
    kept: list[str] = []
    stuck: list[str] = []
    for rel, text in _fitd_notes(vault):
        new, changes, keep, missing = _fitd_shape(rel, text, data)
        kept += keep
        if missing:
            stuck.append(f"{rel}\tthe Blades crew data the publish tool ships could not be read, "
                        f"so this crew's upgrades were not folded into one list: run the update "
                        f"again where the publish tool is installed")
        if new is not None:
            found.append(rel)
            lines += [f"{change} in {rel}" for change in changes]
    items: list[Item] = []
    if found:
        def apply(_value: str | None) -> list[str]:
            done = []
            for rel in found:
                path = vault / rel
                try:
                    text = _read(path)
                except StepFailed:
                    continue        # gone or changed since it was found
                new, changes, _keep, _missing = _fitd_shape(rel, text, _fitd_data())
                if new is None:
                    continue
                write_text_atomic(path, new)
                done += [f"{change} in {rel}" for change in changes]
            return done
        items.append(Item("fitd-sheets", WILL, lines, apply))
    if stuck:
        # past the stamp the release gate would never offer the step again
        items.append(Item("fitd-sheets-data", PERSON, stuck, holds_stamp=True))
    if kept:
        items.append(Item("fitd-sheets-kept", PERSON, kept, notice=True))
    return items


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
    Check("run-sheet-one-section-retired", None, 2,
          "the run sheet's retired one-section setting",
          find_run_sheet_one_section_retired, kind="bookkeeping",
          plain=("Removed the run sheet's one-section setting (vault.run_sheet.one_section): the run sheet is one page now, so nothing reads it.")),
    Check("gurps-unspent-row", UNSPENT_ROW_RELEASE, 3,
          "a GURPS sheet's Unspent points row", find_gurps_unspent_row,
          kind="bookkeeping",
          plain=("Added an Unspent row (0) to the Points Summary of GURPS character sheets that had none, so the character points a night awards have a row to land on. Nothing else in the sheets changed.")),
    Check("prep-checklist", PREP_CHECKLIST_RELEASE, 3,
          "the Wrap-Up checklist's name", find_prep_checklist,
          kind="bookkeeping",
          plain=("Renamed the Keeper Checklist heading in your Wrap-Up notes to Prep Checklist (the list is the GM's own forward tasks, on every system). The items, ticks and strikes under it were not touched.")),
    Check("map-player-version", MAPS_RELEASE, 3, "GM maps and their player maps",
          find_map_player_version, kind="bookkeeping",
          plain=("Linked each GM map (named like \"Hold (GM)\") to the player map of the same name, and marked GM maps as full pictures rather than overlays (keeper_overlay: false). A GM map with no matching player map stays GM-only. Nothing else in the notes changed.")),
    Check("map-of", MAPS_RELEASE, 3, "which place a map shows",
          find_map_of, kind="bookkeeping",
          plain=("Filled in map_of on maps whose place was clear: the one place note that links the map, or the one place with the map's name. A map with more than one candidate, or none, was left blank for campaign-qa to raise. A GM map paired with a player map was not given one (it follows its player map); a GM-only map could be given its own place.")),
    Check("location-root", MAPS_RELEASE, 3, "places with no parent",
          find_location_root, kind="bookkeeping",
          plain=("Set parent_location on place notes that had none to your Campaign Overview, so every place hangs from the top of the tree. Places that already had a parent were left alone.")),
    # A map note only opens in a publish tool that has the new Map mode:
    # band 4, asks_site.
    Check("run-sheet-map-to-note", MAPS_RELEASE, 4,
          "the run sheet's old map setting", find_run_sheet_map_setting,
          asks_site=True, kind="bookkeeping",
          plain=("Turned the run sheet's old map setting (vault.run_sheet.map) into a map note in the folder your Documents live in, plus a GM version when the setting had a separate GM file. The notes point at the map files where they already are; none was copied. On a vault with a publish list the players' map note was added to it. The setting was removed.")),
    Check("fitd-sheets", FITD_SHEETS_RELEASE, 3,
          "Blades scoundrel and crew sheets", find_fitd_sheets,
          kind="bookkeeping",
          plain=("Brought Blades in the Dark character and crew notes to the shapes the live sheets read: each scoundrel gained a healing clock and Insight, Prowess and Resolve XP lines at zero, and its Long-Term Projects read as clock size and segments filled; each crew was marked as a crew (sheet_kind: crew), Turf Claims became Claims, its upgrades, quality, training and vaults became one Crew Upgrades list, and it gained Crew XP and an empty Faction Status table. Anything that could not be read was kept as written and listed.")),
]
