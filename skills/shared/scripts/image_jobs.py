"""Picture jobs: plan which pictures to draw, draw them, keep it all on disk.

`plan` resolves each requested note, builds the whole prompt from the
vault's Image Guidance note, finds likeness reference pictures, applies the
vault's spending limits and saves a job in the machine's cache folder. It
makes no network call and writes nothing into the vault. `draw` sends the
planned pictures (see image_draw.py). The job file holds
everything `draw` and `place` need and nothing secret. Stdlib only.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import sys
import tempfile
import time
import unicodedata
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any, NamedTuple

import image_codex
import image_gemini
import image_guidance
import image_keys
import image_money
import ingest_images
import section
import tool_cache
import schema_rules
import vault_write as vw
import vaultlib as vl

SHAPES = {"pc": "3:4", "npc": "3:4", "creature": "3:4", "heritage": "3:4",
          "document": "3:4", "location": "16:9", "scene": "16:9",
          "faction": "1:1", "organization": "1:1", "item": "1:1"}
SIZE = "1K"
JOB_DAYS = 14
TODAY = date.today     # tests replace this
MAX_REF_BYTES = 5 * 1024 * 1024


def thinking_why(forced: bool = False, likenesses: bool = True) -> str:
    """The sentence that names thinking as the reason a picture costs too
    much: `forced` when the model needs it, else the vault's switch is on.
    `likenesses` is False when no likeness is being left out."""
    if forced:
        return (" This model will not draw without thinking, which costs more: "
                "raise the limit for one attempt"
                + (" to keep likenesses." if likenesses else "."))
    return (" Thinking is on, which costs more: raise the limit for one attempt "
            "or turn thinking off" + (" to keep likenesses." if likenesses else "."))


STATUSES = ("planned", "refused", "trimmed", "drawn", "failed", "kept", "held")


def counted(n: int, noun: str = "picture", plural: str | None = None) -> str:
    """"1 picture", "2 pictures": every count a report prints goes through here."""
    return f"{n} {noun if n == 1 else plural or noun + 's'}"


class Stop(Exception):
    """Planning cannot go on; the message is for the GM, in plain words."""


@dataclass
class Entry:
    n: int
    note: str
    kind: str
    prompt: str
    refs: list[str]
    shape: str
    pending: str
    dest: str
    after: str | None
    replace: bool
    estimate: float | None
    status: str
    attempts: int = 0
    cost: float | None = None
    said: list[str] = field(default_factory=list)
    ext: str | None = None
    usage: dict[str, int] | None = None   # the last billed reply's usage, if it had one


UNASKED_MOST = 10    # more pictures than this unasked: offered as a fill
FREE = ("codex", "self")    # job sources that spend no money
SOURCES = ("codex", "service", "self")   # what `plan --source` takes


@dataclass
class Job:
    id: str
    vault: str
    service: str        # gemini, or a free source: codex, self (the agent)
    model: str
    priced: bool
    unprompted: bool
    spent: float                    # cents this job has spent (draw adds to it)
    entries: list[Entry]
    needs_thinking: bool = False    # the model refused to draw without thinking
    kept_on: str = ""               # ISO date of the latest replace or hold


# --- the job on disk ------------------------------------------------------

# Jobs live in the machine's cache folder. An agent in a sandbox (Codex
# writes only to its workspace and the temp folder) may not write there, and
# then jobs go to the temp folder; the vault is never used. Every command
# finds a job in either place.

TEMP = tempfile.gettempdir     # tests replace this


def roots() -> list[Path]:
    return [tool_cache.cache_root() / "images",
            Path(TEMP()) / "gm-apprentice-images"]


def _writable(root: Path) -> bool:
    try:
        root.mkdir(parents=True, exist_ok=True)
        probe = root / f".probe-{secrets.token_hex(4)}"
        probe.write_bytes(b"")
        probe.unlink()
        return True
    except OSError:
        return False


def folder(job_id: str) -> Path:
    """The job's folder: where it already is, else the first place this
    process can write (the cache folder before the temp folder)."""
    places = roots()
    for root in places:
        if (root / job_id).is_dir():
            return root / job_id
    for root in places:
        if _writable(root):
            return root / job_id
    return places[0] / job_id


LOCK = "draw.lock"
LOCK_HOURS = 2      # a lock older than this is left by a crashed run


def _locked(d: Path) -> bool:
    """Whether a draw is using the job folder `d` (a fresh lock file)."""
    try:
        age = time.time() - (d / LOCK).stat().st_mtime
    except OSError:
        return False
    return age < LOCK_HOURS * 3600


@contextmanager
def draw_lock(job_id: str) -> Iterator[None]:
    """Hold the job's lock file for a whole draw, so nothing moves the job
    underneath it. Raises Stop when another draw holds it."""
    if _bad_id(job_id):
        raise Stop(f"No picture job {job_id} on this machine.")
    lock = folder(job_id) / LOCK
    for _ in range(2):
        try:
            fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            if _locked(lock.parent):
                raise Stop(f"Picture job {job_id} is being drawn by another "
                           "run; wait for it to finish.") from None
            lock.unlink(missing_ok=True)        # stale: a crashed run's
            continue
        except OSError:
            yield                               # cannot lock; the draw goes on
            return
        os.close(fd)
        try:
            yield
        finally:
            lock.unlink(missing_ok=True)
        return
    raise Stop(f"Picture job {job_id} is being drawn by another run.")


def _bad_id(job_id: str) -> bool:
    """Whether `job_id` could name anything but a folder directly in a root."""
    return (not job_id or job_id in (".", "..") or "/" in job_id
            or "\\" in job_id or os.sep in job_id or ".." in job_id)


def adopt(job_id: str) -> None:
    """Move a job left in the temp folder to the cache folder, when this
    process can write there (the system may clear the temp folder early).
    Called only at the start of `plan` and `place`, never from a lookup: a
    draw may be holding the job in memory with its temp paths, so the move
    holds the draw's own lock file for its whole length, and a locked job is
    left alone. Any failure leaves the job where it was."""
    if _bad_id(job_id):
        return
    cache, temp = roots()
    old, new = temp / job_id, cache / job_id
    if not old.is_dir() or _locked(old) or not _writable(cache):
        return
    if (new / "job.json").is_file():
        return
    lock = old / LOCK
    for attempt in range(2):
        try:
            os.close(os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
            break
        except FileExistsError:
            if attempt or _locked(old):
                return
            lock.unlink(missing_ok=True)        # stale: a crashed run's
        except OSError:
            return
    spare = cache / f".moving-{job_id}-{secrets.token_hex(4)}"
    try:
        shutil.copytree(old, spare)
        jf = spare / "job.json"
        data = json.loads(jf.read_text(encoding="utf-8"))
        entries = data.get("entries")
        if not isinstance(entries, list) or not all(
                isinstance(e, dict) for e in entries):
            raise ValueError("the job's entries are unreadable")
        for e in entries:
            pend = e.get("pending")
            if isinstance(pend, str) and Path(pend).parent.name == job_id:
                e["pending"] = str(new / Path(pend).name)
            if e.get("status") in ("drawn", "held") and e.get("ext"):
                if not (spare / f"{Path(str(pend)).name}.{e['ext']}").is_file():
                    raise OSError("a picture file is missing")
        jf.write_text(json.dumps(data, indent=2, ensure_ascii=False),
                      encoding="utf-8")
        (spare / LOCK).unlink(missing_ok=True)  # the copy is not locked
        os.rename(spare, new)
    except (OSError, ValueError):
        shutil.rmtree(spare, ignore_errors=True)
        if not (new / "job.json").is_file():
            lock.unlink(missing_ok=True)
            return                      # failed: the job stays where it was
        # Another process moved it first: the target is the job.
    shutil.rmtree(old, ignore_errors=True)       # takes the lock with it


def adopt_all(vault: Path) -> None:
    """`adopt` for each of this vault's jobs in the temp folder."""
    here = vault.resolve()
    try:
        names = [d.name for d in roots()[1].iterdir()
                 if d.is_dir() and not d.name.startswith(".")]
    except OSError:
        return
    for name in names:
        try:
            data = json.loads((roots()[1] / name / "job.json")
                              .read_text(encoding="utf-8"))
            if Path(data["vault"]).resolve() != here:
                continue
        except (OSError, ValueError, KeyError, TypeError, RuntimeError):
            continue
        try:
            adopt(name)
        except (TypeError, AttributeError, KeyError):
            continue                    # one odd job never stops the others


def job_file(job_id: str) -> Path:
    return folder(job_id) / "job.json"


def save(job: Job) -> Path:
    """Write the job whole or not at all (temp file, then rename)."""
    where = job_file(job.id)
    where.parent.mkdir(parents=True, exist_ok=True)
    tmp = where.with_name(f"job.json.{secrets.token_hex(4)}.tmp")
    try:
        tmp.write_text(json.dumps(asdict(job), indent=2, ensure_ascii=False),
                       encoding="utf-8")
        os.replace(tmp, where)
    finally:
        tmp.unlink(missing_ok=True)
    return where


def _number(x: Any, maybe: bool = False) -> bool:
    return (x is None and maybe) or (
        isinstance(x, (int, float)) and not isinstance(x, bool))


def _sound(job: Job) -> bool:
    """Whether the fields the commands compute with have the right types (a
    job file edited by hand may not)."""
    def whole(x: Any) -> bool:
        return isinstance(x, int) and not isinstance(x, bool)
    return _number(job.spent) and all(
        whole(e.n) and whole(e.attempts) and isinstance(e.status, str)
        and _number(e.estimate, True) and _number(e.cost, True)
        and isinstance(e.refs, list) and all(isinstance(r, str) for r in e.refs)
        and isinstance(e.pending, str) and isinstance(e.dest, str)
        for e in job.entries)


def load(job_id: str) -> Job:
    if _bad_id(job_id):
        raise Stop(f"No picture job {job_id} on this machine.")
    try:
        data = json.loads(job_file(job_id).read_text(encoding="utf-8"))
        entries = [Entry(**e) for e in data.pop("entries")]
        job = Job(**data, entries=entries)
    except FileNotFoundError:
        raise Stop(f"No picture job {job_id} on this machine.") from None
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        raise Stop(f"Picture job {job_id} could not be read.") from None
    if not _sound(job):
        raise Stop(f"Picture job {job_id} could not be read.")
    return job


class Waiting(NamedTuple):
    """A job of this vault that is not finished."""
    id: str
    to_draw: int        # planned, or failed and can be tried again
    to_place: int       # drawn and not yet looked at and placed
    source: str         # codex, self or the service
    unprompted: bool
    notes: list[str]    # the notes it draws for, in order, each once


def _vault_jobs(vault: Path) -> Iterator[tuple[str, Job, float]]:
    """Every readable job of this vault, finished or not, as (id, job, the
    job file's modified time); a job file that cannot be read is passed over."""
    here = vault.resolve()
    seen: set[str] = set()
    for root in roots():
        try:
            folders = [d for d in root.iterdir() if d.is_dir()]
        except OSError:
            continue
        for d in folders:
            if (d.name in seen or d.name.startswith(".")
                    or not (d / "job.json").is_file()):
                continue
            seen.add(d.name)
            try:
                job = load(d.name)
                if Path(job.vault).resolve() != here:
                    continue
                when = job_file(d.name).stat().st_mtime
            except (Stop, OSError, TypeError, ValueError, RuntimeError):
                continue
            yield d.name, job, when


def has_job(vault: Path) -> bool:
    """Whether any picture job, waiting or past, was ever made for this vault
    (one that is still kept: finished jobs are pruned in time)."""
    return next(_vault_jobs(vault), None) is not None


PICTURE_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".gif")


def uses_pictures(vault: Path, guidance_rel: str) -> bool:
    """Whether the vault already uses pictures, with no picture source saved
    in its settings: an Image Guidance note, a scene picture filed by `gma
    image` (`_attachments/scenes/`), or a picture job made for it (#1006)."""
    note = inside(vault, guidance_rel) if guidance_rel else None
    if note is not None and note.is_file():
        return True
    try:
        if any(n.lower().endswith(PICTURE_EXTS)
               for n in os.listdir(vault / "_attachments" / "scenes")):
            return True
    except OSError:
        pass
    return has_job(vault)


def waiting(vault: Path) -> list[Waiting]:
    """This vault's jobs that are not finished, newest first, so a later
    session can carry on with a job a skill left. A job file that cannot be
    read is passed over."""
    found: list[tuple[float, Waiting]] = []
    for _id, job, when in _vault_jobs(vault):
        to_draw = sum(e.status in ("planned", "failed") for e in job.entries)
        to_place = sum(e.status == "drawn" for e in job.entries)
        if to_draw or to_place:
            notes = list(dict.fromkeys(Path(e.note).stem for e in job.entries))
            found.append((when, Waiting(job.id, to_draw, to_place,
                                        job.service, job.unprompted, notes)))
    found.sort(key=lambda f: (f[0], f[1].id), reverse=True)
    return [w for _when, w in found]


_ID_DATE = re.compile(r"^(\d{4})(\d{2})(\d{2})")


def _age_dates(path: Path) -> list[date]:
    """The dates a job folder counts as made on: the one in its name, and
    when it and its job file were last changed. The oldest decides."""
    found: list[date] = []
    m = _ID_DATE.match(path.name)
    if m:
        try:
            found.append(date(*(int(g) for g in m.groups())))
        except ValueError:
            pass
    for p in (path, path / "job.json"):
        try:
            found.append(date.fromtimestamp(p.stat().st_mtime))
        except OSError:
            pass
    return found


def _kept_on(path: Path) -> date | None:
    """The date the job last held a file the GM may still want (a replaced
    original or a held picture), when its job file says."""
    try:
        data = json.loads((path / "job.json").read_text(encoding="utf-8"))
        return datetime.strptime(data["kept_on"], "%Y-%m-%d").date()
    except (OSError, ValueError, KeyError, TypeError):
        return None


def prune(today: date) -> None:
    """Remove job folders older than JOB_DAYS. A job's age counts from when
    it was made, or from its latest replace or hold when that is later, so a
    kept file lasts JOB_DAYS from the day it was kept."""
    found: list[Path] = []
    for root in roots():
        try:
            found += sorted(root.iterdir()) if root.is_dir() else []
        except OSError:
            continue
    for d in found:
        if not d.is_dir():
            continue
        dates = _age_dates(d)
        if not dates:
            continue
        if d.name.startswith("."):      # a move's leftover, once it is old
            if (today - min(dates)).days > 1:
                shutil.rmtree(d, ignore_errors=True)
            continue
        born = min(dates)
        kept = _kept_on(d)
        if kept is not None and kept > born:
            born = kept
        if (today - born).days > JOB_DAYS:
            shutil.rmtree(d, ignore_errors=True)


# --- the requests file ----------------------------------------------------

def read_requests(path: Path) -> list[dict[str, Any]]:
    """The requests from the file `path`, or from stdin when it is `-` (so
    an agent needs no requests file, in the vault or anywhere)."""
    try:
        text = (sys.stdin.read() if str(path) == "-"
                else path.read_text(encoding="utf-8"))
        data = json.loads(text)
    except FileNotFoundError:
        raise Stop(f"The requests file {path} was not found.") from None
    except (OSError, UnicodeDecodeError, ValueError) as e:
        raise Stop(f"The requests file {path} could not be read as JSON "
                   f"({e.__class__.__name__}).") from None
    return check_requests(data)


def missing(vault: Path, pcs: bool) -> list[tuple[str, str]]:
    """The notes a fill would draw: (kind, vault-relative path) for every
    note of a kind the vault's `vault.images.kinds` lists (a PC only with
    `pcs`) whose `portrait` is blank, sorted by kind then path. Scene
    pictures are never listed (a played session's scenes are their own
    request). A portrait that names a file, even a missing one, is not
    blank: replacing it is the GM's to ask for by name. A note `plan` would
    refuse (its picture file is already there, or its name leaves nothing to
    call one) is not listed either."""
    kinds = set(image_money.limits(vault).kinds) - {"scene"}
    if pcs:
        kinds.add("pc")
    found = []
    for rel, text in vl.vault_files(vault):
        if rel.startswith(("_meta/", "_attachments/")):
            continue
        kind = vl.entity_type(vl.extract_frontmatter(text))
        if kind not in kinds or kind not in SHAPES:
            continue
        portrait, _close, why_not = read_portrait(rel, note_lines(text))
        if why_not or portrait or not _slug(Path(rel).stem):
            continue
        # `plan` refuses a note whose picture file is already there.
        if not existing_pictures(vault, _dest(kind, rel, None)):
            found.append((kind, rel))
    return sorted(found)


def check_requests(data: Any) -> list[dict[str, Any]]:
    if not isinstance(data, list) or not all(isinstance(r, dict) for r in data):
        raise Stop("The requests must be a JSON list of objects, one per picture.")
    for i, r in enumerate(data, 1):
        for key in ("for", "subject"):
            if not isinstance(r.get(key), str) or not r[key].strip():
                raise Stop(f"Request {i} needs a {key!r} (words).")
        for key in ("blocks", "shows"):
            v = r.get(key, [])
            if not isinstance(v, list) or not all(isinstance(x, str) for x in v):
                raise Stop(f"Request {i}: {key!r} must be a list of words.")
        for key in ("after", "name"):
            if key in r and not isinstance(r[key], str):
                raise Stop(f"Request {i}: {key!r} must be words.")
    return data


# --- planning -------------------------------------------------------------

def find_key(service: str) -> str:
    """The service's key, or a `Stop` saying in plain words why there is none."""
    try:
        found = image_keys.find(service)
    except image_keys.StoreUnavailable as busy:
        raise Stop(str(busy)) from None
    except ValueError:
        raise Stop(f"There is no drawing service called {service}.") from None
    if found is None:
        raise Stop(f"No key found for {service}. Run in your own "
                   f"terminal: "
                   + vl.terminal_command("image", "key", service))
    return found[0]


# What a picture costs, the one rule `plan` and `draw` share: for a model the
# adapter has rates for, its estimate before the call and the reply's real
# cost after it; the GM's stated `vault.images.price` only for a model with
# no rates.

def stated_price(model: str, price: float | None) -> float | None:
    """The stated price when it is the one that counts (the adapter has no
    rates for `model`), else None."""
    return price if image_gemini.estimate(model, SIZE, 0, 0) is None else None


def estimate(model: str, price: float | None, refs: int, prompt_bytes: int,
             thinking: bool) -> float | None:
    """What one attempt is taken to cost before it is sent; None when the
    price is not known."""
    got = image_gemini.estimate(model, SIZE, refs, prompt_bytes, thinking)
    return got if got is not None else stated_price(model, price)


def is_priced(model: str, price: float | None) -> bool:
    """Whether the cost of a picture can be worked out at all."""
    return estimate(model, price, 0, 0, False) is not None


def unpriced_message(model: str) -> str:
    return (f"The apprentice does not know what {model} costs, so it cannot "
            "limit spending on it: the limit per attempt, the cap per run and "
            "the month's ceiling will not apply. To draw anyway: gma publish "
            "settings set vault.images.unpriced on. To keep the limits, state "
            "the price: gma publish settings set vault.images.price <cents>")


def _slug(stem: str) -> str:
    return ingest_images.slugify(unicodedata.normalize("NFC", stem))


_WRAP_TAIL = re.compile(r"[\s_-]*wrap[\s_-]*up$", re.IGNORECASE)


def _dest(kind: str, rel: str, name: str | None) -> str:
    stem = Path(rel).stem
    if kind == "scene":
        base = _WRAP_TAIL.sub("", unicodedata.normalize("NFC", stem)) or stem
        return f"_attachments/scenes/{_slug(base)}-{_slug(name or '')}"
    return f"_attachments/{ingest_images.FOLDER[kind]}/{_slug(stem)}"


# What is already at a picture's place, and what a note's `portrait` holds:
# one reading for `plan` (before money is spent) and `place` (before the vault
# is touched), so the two never disagree.

def fold(s: str) -> str:
    return unicodedata.normalize("NFC", s).casefold()


def inside(vault: Path, rel: str) -> Path | None:
    """The file `rel` names, when it stays inside the vault."""
    full = vault / rel
    try:
        full.resolve().relative_to(vault.resolve())
    except (ValueError, OSError, RuntimeError):
        return None
    return full


def existing_pictures(vault: Path, dest: str) -> list[str]:
    """Pictures at `dest` under any extension, names compared case-folded."""
    folder = inside(vault, dest)
    if folder is None:
        return []
    want = fold(Path(dest).name)
    try:
        names = sorted(os.listdir(folder.parent))
    except OSError:
        return []
    return [(Path(dest).parent / n).as_posix() for n in names
            if (folder.parent / n).is_file()
            and fold(Path(n).stem) == want]


def note_lines(text: str) -> list[str]:
    """A note's lines, each with its line end, as `frontmatter_span` reads them."""
    tl = text.split("\n")
    return [ln + "\n" for ln in tl[:-1]] + ([tl[-1]] if tl[-1] else [])


def portrait_of(lines: list[str], close: int) -> tuple[str, bool]:
    """The note's portrait as (path, odd): odd when the field is a list or
    has child lines, which is never blank."""
    for i in range(1, close):
        m = re.match(r"portrait:(.*)$", lines[i].rstrip("\r\n"))
        if not m:
            continue
        raw = m.group(1).strip()
        nxt = lines[i + 1] if i + 1 < close else ""
        if raw[:1] in ("[", "{", "|", ">") or (
                raw in ("", "#") and nxt[:1] in (" ", "\t", "-")):
            return "", True
        value = vl.scalar_value(raw) if raw else ""
        return ("" if value.casefold() in ("null", "~") else value), False
    return "", False


def read_portrait(note: str, lines: list[str]) -> tuple[str, int, str | None]:
    """A note's portrait, the index of the line closing its frontmatter, and
    why a picture cannot be set on it (None when it can): no frontmatter,
    frontmatter that cannot be read, or a portrait that is not a single path."""
    close, err = vl.frontmatter_span(lines)
    if err:
        return "", close, (f"{note} has no frontmatter to hold a picture"
                           if err.startswith("no frontmatter")
                           else f"{note} has frontmatter that could not be read")
    portrait, odd = portrait_of(lines, close)
    if odd:
        return "", close, (f"{note} already has a picture (its portrait is "
                           "not a single path)")
    return portrait, close, None


def _portrait(fm: dict[str, Any] | None) -> str:
    """The `portrait` field, read the way ingest_images reads it."""
    raw = (fm or {}).get("portrait")
    return vl.scalar_value(raw) if isinstance(raw, str) else ""


_LABEL_LINE = re.compile(r"^\s*\*\*[^*\n]+:\*\*")


def _paragraphs(lines: list[str], start: int, end: int,
                per_line: bool = False) -> list[tuple[str, int]]:
    """The paragraphs among `lines[start:end]`, each with the index of its
    last line. Code fences and headings are not paragraphs. `per_line` (a
    prep scene, whose labelled lines run on with no blank line between):
    a line opening with a `**Label:**` is a paragraph of its own, which
    ends at the next blank line or the next such label, so hard-wrapped
    prose stays whole."""
    paras: list[tuple[str, int]] = []
    cur: list[str] = []
    fence: str | None = None
    items = vl.ListState()
    for i in range(start, end):
        ln = lines[i]
        fence, is_fence_line = vl.fence_step(ln, fence, items=items)
        if (is_fence_line or fence is not None
                or vl.SECTION_HEADING_RE.match(ln) or not ln.strip()):
            if cur:
                paras.append((" ".join(cur), i - 1))
                cur = []
            continue
        if per_line and cur and _LABEL_LINE.match(ln):
            paras.append((" ".join(cur), i - 1))
            cur = []
        cur.append(ln.strip())
    if cur:
        paras.append((" ".join(cur), end - 1))
    return paras


def recap_spans(text: str) -> list[tuple[str, int]] | None:
    """The paragraphs of the Narrative Recap (or Recap) section, each with
    the index of its last line (text split on "\n"), or None when the note
    has neither. A prep scene note (`type: scene`) has no recap: its whole
    body is read instead, so a picture can go after its "Show the players"
    line (#993). Code fences and headings are not paragraphs."""
    lines = text.split("\n")
    for title in ("Narrative Recap", "Recap"):
        found = vl.find_section_lines(lines, [title], first=True)
        if isinstance(found, tuple):
            return _paragraphs(lines, found[0] + 1, found[1])
    if vl.entity_type(vl.extract_frontmatter(text)) == "scene":
        close, err = vl.frontmatter_span([ln + "\n" for ln in lines])
        return _paragraphs(lines, 0 if err else close + 1, len(lines), per_line=True)
    return None


def after_hits(spans: list[tuple[str, int]], after: str) -> list[int]:
    """Which recap paragraphs open with the words `after` (ending at a word
    boundary; runs of whitespace as one space, case ignored): the indexes
    into `spans`. The one rule `plan` and `place` both find a scene's
    paragraph by."""
    want = _squash(after)
    # The words end at a word boundary: "The miller" is not "The millers".
    edge = not want[-1:].isalnum()

    def opens(p: str) -> bool:
        text = _squash(p)
        return text.startswith(want) and (
            edge or not text[len(want):len(want) + 1].isalnum())
    return [i for i, (p, _) in enumerate(spans) if opens(p)]


def _squash(s: str) -> str:
    return " ".join(unicodedata.normalize("NFC", s).split()).casefold()


CHARACTER_KINDS = ("pc", "npc", "creature")


class _Ref(NamedTuple):
    note: str
    path: str
    character: bool


def _reference(ctx: _Ctx, raw: str) -> tuple[_Ref | None, str | None]:
    """A usable likeness picture, else the plain line saying why not."""
    def skip(why: str) -> tuple[None, str]:
        return None, f"left out the reference picture for {raw}: {why}"
    try:
        rel = section.resolve_note(ctx.batch, raw, ctx.names)
    except vw.WriteError as err:
        # Several notes share the name: say so, so the path gets passed.
        why = str(err).removeprefix(f"{raw}: ")
        return skip(why if "notes match" in why else "no such note")
    try:
        fm = vl.extract_frontmatter(ctx.batch.read(rel))
    except vw.WriteError:
        return skip("no such note")
    portrait = _portrait(fm)
    if not portrait:
        return skip("it has no portrait")
    root = ctx.vault.resolve()
    try:
        path = (ctx.vault / portrait).resolve()
        if not path.is_relative_to(root):
            return None, (f"{raw}'s picture is outside the vault; "
                          "not used as a reference")
        if path.stat().st_size > MAX_REF_BYTES:
            return skip("it is over 5 MB")
        head = path.read_bytes()[:8]
    except FileNotFoundError:
        return skip("the file is missing")
    except (OSError, ValueError, RuntimeError):
        return skip("it could not be read")
    if not (head.startswith(b"\x89PNG\r\n\x1a\n") or head.startswith(b"\xff\xd8\xff")):
        return skip("it is not a PNG or JPEG")
    return _Ref(rel, str(path), vl.entity_type(fm) in CHARACTER_KINDS), None


def _gather_refs(ctx: _Ctx, e: Entry, shows: list[str]) -> list[str]:
    """Rule 7: the likeness pictures, in order, within the service's caps."""
    accepts = image_gemini.ACCEPTS
    found: list[_Ref] = []
    seen: set[str] = set()
    for raw in shows:
        ref, why = _reference(ctx, raw)
        if why:
            if why not in e.said:
                e.said.append(why)
        elif ref and ref.note not in seen:
            seen.add(ref.note)
            found.append(ref)
    kept: list[str] = []
    characters = 0
    for ref in found:
        if ref.character and characters >= accepts.characters:
            e.said.append(f"only {counted(accepts.characters, 'character likeness', 'character likenesses')} "
                          f"can be sent with one picture; {ref.note} was left out")
        elif len(kept) >= accepts.references:
            e.said.append(f"only {counted(accepts.references, 'reference picture')} can "
                          f"be sent with one picture; {ref.note} was left out")
        else:
            kept.append(ref.path)
            characters += ref.character
    return kept


@dataclass
class _Ctx:
    vault: Path
    lim: image_money.Limits
    guidance: image_guidance.Guidance
    batch: vw.Batch
    names: dict[str, list[str]]
    priced: bool
    unprompted: bool
    model: str


def _refuse(e: Entry, why: str) -> None:
    e.status = "refused"
    e.said.append(why)


def _read_note(ctx: _Ctx, e: Entry, raw: str) -> tuple[str, dict[str, Any] | None] | None:
    """Find the note and its kind; refuse when it is not one we can draw."""
    try:
        rel = section.resolve_note(ctx.batch, raw, ctx.names)
        text = ctx.batch.read(rel)
    except vw.WriteError as err:
        _refuse(e, str(err))
        return None
    e.note = rel
    fm = vl.extract_frontmatter(text)
    etype = vl.entity_type(fm)
    e.kind = "scene" if etype in vl.WRAP_UP_TYPES else etype
    if etype == "session" and not _session_takes_scenes(ctx, e, text, fm):
        return None
    if etype == "session":
        e.kind = "scene"
    if e.kind not in SHAPES:
        _refuse(e, f"pictures for a {e.kind or 'plain'} note are not supported yet")
        return None
    e.shape = SHAPES[e.kind]
    return text, fm


def _session_wrap_up(ctx: _Ctx, rel: str, text: str) -> str | None:
    """The Wrap-Up the site pairs with the session note at `rel`, as its
    Story page does: the note's `documents.wrap_up`, a Wrap-Up whose
    `session:` names it, or the one Wrap-Up in its folder when that names no
    session. A link to a note not written yet is no Wrap-Up."""
    def resolved(raw: Any) -> str | None:      # a frontmatter value: a link, a number, None
        target = vl.wikilink_target(raw) if isinstance(raw, str) else ""
        if not target.strip():
            return None
        try:
            return section.resolve_note(ctx.batch, target, ctx.names)
        except vw.WriteError:
            return None
    own = resolved(vl.nested_mapping(text, "documents").get("wrap_up", ""))
    if own:
        return own
    def folder_of(path: str) -> str:
        return path.rsplit("/", 1)[0] if "/" in path else ""
    sessions: set[str] = set()                 # every session note
    claimed: set[str] = set()                  # Wrap-Ups a session's documents.wrap_up names
    in_folder: list[tuple[str, str | None]] = []   # (path, the note its session: names)
    for other, body in vl.vault_files(ctx.vault):
        fm = vl.extract_frontmatter(body) or {}
        etype = vl.entity_type(fm)
        if etype == "session":
            sessions.add(other)
            named = resolved(vl.nested_mapping(body, "documents").get("wrap_up", ""))
            if named:
                claimed.add(named)
            continue
        if etype not in vl.WRAP_UP_TYPES:
            continue
        back = resolved(fm.get("session"))
        if back == rel:
            return other
        if folder_of(other) == folder_of(rel):
            in_folder.append((other, back))
    # The folder's one Wrap-Up stands in only when it is linked to no session, as the
    # publisher's isLinkedWrapUp reads it: a `session:` naming no session note (a bare
    # number, a stale title) links nothing.
    if len(in_folder) == 1:
        wrap, back = in_folder[0]
        if back not in sessions and wrap not in claimed:
            return wrap
    return None


def _session_takes_scenes(ctx: _Ctx, e: Entry, text: str,
                          fm: dict[str, Any] | None) -> bool:
    """A session note keeps its own Narrative Recap when it has no Wrap-Up
    (#837), and its Story page shows that recap: a scene picture goes there
    as in a Wrap-Up's. Refused, with the reason, for a session not yet
    played (the picture would show prep on the players' site), one with a
    Wrap-Up (whose recap the Story page shows) and one with no recap."""
    fm = fm or {}
    status = str(fm.get("status") or "").strip().lower()
    if status in schema_rules.SESSION_NOT_YET_RUN:
        _refuse(e, f"this session is not played yet (status: {status}), so "
                "its pictures would show prep on the players' site")
        return False
    wrap_rel = _session_wrap_up(ctx, e.note, text)
    if wrap_rel:
        _refuse(e, f"this session has a Wrap-Up ({wrap_rel}), whose "
                "recap its Story page shows: plan the picture on the Wrap-Up")
        return False
    if recap_spans(text) is None:
        _refuse(e, "this session note has no Narrative Recap section; a scene "
                "picture goes after a paragraph of a recap")
        return False
    return True


def _check_unprompted(ctx: _Ctx, e: Entry) -> bool:
    """Rule 4 (per picture): a PC, or a kind not listed, is not drawn unasked."""
    if not ctx.unprompted:
        return True
    if e.kind == "pc":
        _refuse(e, "a player's character is drawn only when asked for")
    elif e.kind not in ctx.lim.kinds:
        _refuse(e, f"{e.kind} pictures are not drawn without being asked for")
    else:
        return True
    return False


def _set_dest(e: Entry, req: dict[str, Any]) -> bool:
    """The destination; refuse a scene missing its words or a name with
    nothing left of it once made into a file name."""
    name = str(req.get("name", "")).strip()
    after = (e.after or "").strip()
    if e.kind == "scene" and (not name or not after):
        _refuse(e, "a scene picture needs both `after` (the opening words "
                   "of the recap paragraph) and `name`")
        return False
    stem = _slug(Path(e.note).stem)
    if not (_slug(name) if e.kind == "scene" else stem):
        _refuse(e, "that name leaves nothing to call the picture file")
        return False
    e.dest = _dest(e.kind, e.note, name if e.kind == "scene" else None)
    return True


def _check_existing(ctx: _Ctx, e: Entry, text: str) -> bool:
    """Rule 5: an existing picture stays unless the request says replace. A
    note `place` could not set a picture on is refused now, before money is
    spent, in `place`'s words."""
    portrait = ""
    if e.kind != "scene":
        portrait, _, why = read_portrait(e.note, note_lines(text))
        if why:
            _refuse(e, why)
            return False
    if e.replace:
        return True
    if existing_pictures(ctx.vault, e.dest) or portrait:
        _refuse(e, "it already has a picture")
        return False
    return True


def _check_scene_place(e: Entry, text: str) -> bool:
    """Rule 6: `after` must open exactly one paragraph of the recap."""
    spans = recap_spans(text)
    if spans is None:
        _refuse(e, "this note has no Narrative Recap section")
        return False
    hits = after_hits(spans, e.after or "")
    if len(hits) != 1:
        _refuse(e, f"the opening words {e.after!r} match "
                + ("no paragraph" if not hits else f"{len(hits)} paragraphs")
                + " of the Narrative Recap; they must match exactly one")
        return False
    return True


def _fit_cost(ctx: _Ctx, e: Entry, refs: list[str]) -> list[str] | None:
    """Rule 8: the estimate, dropping references to fit one attempt."""
    if not ctx.priced:
        return refs
    lim = ctx.lim
    model = ctx.model
    prompt_bytes = len(e.prompt.encode("utf-8"))

    def cost(k: int) -> float:
        got = estimate(model, lim.price, k, prompt_bytes, lim.thinking)
        assert got is not None      # priced
        return got
    fitted = image_money.fit(cost, len(refs), lim.attempt)
    if fitted is None:
        _refuse(e, "over the limit for one attempt"
                + ("." + thinking_why(likenesses=False) if lim.thinking else ""))
        return None
    keep, e.estimate = fitted
    if keep < len(refs):
        e.said.append(f"dropped {counted(len(refs) - keep, 'reference picture')} "
                      "to stay within the limit for one attempt"
                      + (thinking_why() if lim.thinking else ""))
    return refs[:keep]


def _plan_one(ctx: _Ctx, e: Entry, req: dict[str, Any]) -> None:
    """Rules 4 to 8 for one picture, in the brief's order."""
    got = _read_note(ctx, e, req["for"])
    if got is None or not _check_unprompted(ctx, e):
        return
    text, _ = got
    if not _set_dest(e, req) or not _check_existing(ctx, e, text):
        return
    if e.kind == "scene" and not _check_scene_place(e, text):
        return
    refs = _gather_refs(ctx, e, req.get("shows", []))
    e.prompt, missing = image_guidance.compose(
        ctx.guidance, req.get("blocks", []), req["subject"])
    for m in missing:
        e.said.append(f"no block called {m!r} in the Image Guidance note")
    kept = _fit_cost(ctx, e, refs)
    if kept is None:
        return
    e.refs = kept
    e.status = "planned"


def _settle(entries: list[Entry], lim: image_money.Limits,
            month_spent: float, priced: bool) -> None:
    """Rules 9 and 3: go through the planned pictures in order. A picture
    for a place an earlier survivor already holds is refused; otherwise it
    is trimmed when a cap says so, or it survives and holds its place. A
    picture that was refused or trimmed never blocks a later one."""
    run_spent = 0.0
    stopped: str | None = None
    claimed: set[str] = set()
    for e in entries:
        if e.status != "planned":
            continue
        if e.dest.casefold() in claimed:
            e.said.clear()      # only the duplicate sentence: earlier lines are moot
            _refuse(e, "another picture in this plan goes to the same place")
            e.prompt, e.refs, e.estimate = "", [], None
            continue
        if priced:
            assert e.estimate is not None
            why = stopped or image_money.room(
                lim, run_spent, month_spent + run_spent, e.estimate)
            if why:
                stopped = why
                e.status = "trimmed"
                e.said.append(why)
                continue
            run_spent += e.estimate
        claimed.add(e.dest.casefold())


NO_SERVICE = ("Choose a picture service and model first: gma publish "
              "settings set vault.images.service gemini …")


CHOOSE = ("Choose how this vault's pictures are drawn: gma publish settings "
          "set vault.images.source codex (an installed Codex on a ChatGPT "
          "plan, no money), self (the apprentice's own image tool, no money) "
          "or service (a picture service and model on your key, paid).")


def choose_source(lim: image_money.Limits, source: str | None) -> str:
    """Who draws this job: `codex`, `self` or the configured service's name.
    Always the GM's choice: `plan --source` (given on the GM's word), else
    `vault.images.source`; with neither, a service and model the GM has set
    count as choosing the service. Nothing is picked for the GM."""
    want = source or lim.source or ("service" if lim.service else None)
    if want is None:
        raise Stop(CHOOSE)
    if want == "self":
        return "self"
    if want == "codex":
        state = image_codex.login()
        if state.state != "chatgpt":
            raise Stop(image_codex.why_not(state))
        return "codex"
    if want != "service":
        raise Stop(f"There is no picture source called {want}; try: "
                   + ", ".join(SOURCES))
    if not lim.service or not lim.model:
        raise Stop(NO_SERVICE)
    return lim.service


def plan(vault: Path, requests: list[dict[str, Any]], unprompted: bool,
         today: date, source: str | None = None) -> Job:
    requests = check_requests(requests)
    lim = image_money.limits(vault)
    service = choose_source(lim, source)
    free = service in FREE
    if free:
        model, priced = service, False
    else:
        assert lim.model
        model = lim.model
        find_key(service)
        priced = is_priced(model, lim.price)
        if not priced and not lim.unpriced:
            raise Stop(unpriced_message(model))
    if unprompted and not lim.auto:
        raise Stop("Drawing without asking is off for this vault.")
    if unprompted and len(requests) > UNASKED_MOST:
        raise Stop(f"{counted(len(requests))} were asked for without the GM: "
                   f"more than {UNASKED_MOST} are never drawn unasked. Offer "
                   "them to the GM as a fill; nothing was planned.")
    try:
        guidance = image_guidance.read(vault, lim.guidance)
    except (OSError, UnicodeDecodeError, vl.PublishToolUnavailable):
        raise Stop(f"The Image Guidance note at {lim.guidance} could not "
                   "be read.") from None
    if unprompted and not guidance.found:
        raise Stop("No Image Guidance note yet, so nothing is drawn without "
                   "asking: offer to draft it with the GM first. Nothing "
                   "was planned.")
    month_spent = image_money.spent(vault, today)
    prune(today)

    job_id = f"{today:%Y%m%d}-{secrets.token_hex(3)}"
    home = folder(job_id)     # chosen once: each choice writes a probe file
    ctx = _Ctx(vault, lim, guidance, vw.Batch(vault),
               section.name_index(vl.vault_files(vault)), priced, unprompted, model)
    entries: list[Entry] = []
    for n, req in enumerate(requests, 1):
        e = Entry(n=n, note=req["for"], kind="", prompt="", refs=[],
                  shape="", pending=str(home / f"{n:02d}"), dest="",
                  after=req.get("after"), replace=req.get("replace") is True,
                  estimate=None, status="refused")
        if n == 1 and not guidance.found:
            e.said.append("No Image Guidance note yet; pictures are drawn "
                          "with no campaign style.")
        entries.append(e)
        _plan_one(ctx, e, req)
    _settle(entries, lim, month_spent, priced)

    job = Job(id=job_id, vault=str(vault.resolve()), service=service,
              model=model, priced=priced, unprompted=unprompted,
              spent=0.0, entries=entries)
    try:
        save(job)
    except OSError as err:
        raise Stop("The picture job could not be saved "
                   f"({err.__class__.__name__}). It needs to write to "
                   + " or ".join(str(r) for r in roots())
                   + "; in a sandbox, allow one of them.") from None
    return job
