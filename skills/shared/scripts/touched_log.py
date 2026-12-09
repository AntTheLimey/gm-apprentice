#!/usr/bin/env python3
"""touched_log.py: which entity notes the GM made or edited, `_meta/touched.json`.

    {"version": 1, "wrapup_at": "<UTC ISO time>",
     "notes": {"<vault-relative path>.md": "<UTC ISO time>"}}

`wrapup_at` (latest wins) is when the last wrap-up write happened: the run
sheet counts only notes touched after it, so prep made before play, or fixes
made in the wrap-up, never read as what is coming.

One entry per note, the latest time wins. The run sheet reads it on a night
with no Plan: the people and places the GM touched since the last session
are a strong sign of what is coming. The file system cannot say (a sync or
a migration rewrites every note), so `vault_write.apply` records it, for
the writes a GM asked for (see `skip_batch`). Library module, no CLI.

Bounded: each write drops entries whose note is gone and entries older
than KEEP_DAYS. A missing or corrupt file is read as empty and rewritten;
a failure here never blocks the vault write it follows. The publish tool
never copies `_meta/` into the site.
"""

from __future__ import annotations

import json
from collections.abc import Iterable
from typing import Any
from datetime import datetime, timedelta, timezone
from pathlib import Path

import schema_rules
from migrate_core import StepFailed, write_text_atomic
from vaultlib import (entity_type, extract_frontmatter, is_record_copy,
                      is_skipped_path, run_sheet_left_out)

TOUCHED_FILE = "_meta/touched.json"
KEEP_DAYS = 90
# Commands that write up a played session: they touch everything the last
# session used, which says what happened, not what is coming.
WRAPUP_COMMANDS = frozenset({"wrapup-new", "wrapup-add", "wrapup-settle",
                             "scene-played", "scene-paused"})
# The entity types a GM prepares from: the notes the run sheet names (every
# type folder's, and the prop's), a PC apart.
ENTITY_TYPES: frozenset[str] = schema_rules.NAMED_TYPES


def skip_batch(commands: Iterable[tuple[str, list[str]]]) -> bool:
    """Whether a batch of (command, args) is a wrap-up and records nothing:
    a wrap-up command, or any block fed from a Wrap-Up (`story --wrapup W`,
    `threads --wrapup W`, `names --wrapup W`)."""
    return any(c in WRAPUP_COMMANDS
               or any(x == "--wrapup" or x.startswith("--wrapup=") for x in a)
               for c, a in commands)


def _stamp(when: datetime) -> str:
    return when.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _load(vault: Path) -> dict[str, Any]:
    try:
        data = json.loads((vault / TOUCHED_FILE).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def read(vault: Path) -> dict[str, str]:
    """The log's notes, or {} for a missing, corrupt or odd-shaped file."""
    notes = _load(vault).get("notes")
    if not isinstance(notes, dict):
        return {}
    return {k: v for k, v in notes.items()
            if isinstance(k, str) and isinstance(v, str)}


def _save(vault: Path, notes: dict[str, str], wrapup_at: object) -> None:
    body: dict[str, object] = {"version": 1}
    if isinstance(wrapup_at, str):
        body["wrapup_at"] = wrapup_at
    body["notes"] = dict(sorted(notes.items()))
    write_text_atomic(vault / TOUCHED_FILE, json.dumps(
        body, indent=1, ensure_ascii=False) + "\n")


def record_wrapup(vault: Path, now: datetime | None = None) -> None:
    """A wrap-up wrote: note the time (latest wins). Never raises."""
    try:
        _save(vault, read(vault), _stamp(now or datetime.now(timezone.utc)))
    except (OSError, StepFailed, ValueError):
        pass


def record(vault: Path, texts: dict[str, str], changed: Iterable[str],
           now: datetime | None = None) -> list[str]:
    """Log the changed notes that are entity notes; returns those logged.
    Never raises: the vault write has already happened."""
    try:
        when = now or datetime.now(timezone.utc)
        hit = [rel for rel in changed
               if rel.lower().endswith(".md")
               and not (is_record_copy(rel) or is_skipped_path(rel)
                        or run_sheet_left_out(rel))
               and entity_type(extract_frontmatter(texts.get(rel, "")))
               .strip().lower() in ENTITY_TYPES]
        if not hit:
            return []
        cutoff = _stamp(when - timedelta(days=KEEP_DAYS))
        notes = {rel: at for rel, at in read(vault).items()
                 if at >= cutoff and (vault / rel).is_file()}
        for rel in hit:
            notes[rel] = _stamp(when)
        _save(vault, notes, _load(vault).get("wrapup_at"))
        return hit
    except (OSError, StepFailed, ValueError):
        return []
