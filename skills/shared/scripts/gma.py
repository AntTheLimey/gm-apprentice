#!/usr/bin/env python3
"""gma: one entry point for the gm-apprentice vault scripts.

    gma <command> [args...]

Each command is one of the scripts beside this file; `gma <name> args` runs
that script's `main(args)`. `gma publish args` runs the publish tool under
node; `gma llms [<command>]` prints the command reference. COMMANDS is
plain data (module name and one-line summary) so another implementation
can read the same table.

A module is imported only when its command runs; `full_tree()` imports them
all, for the docs generator and the tests.
"""

from __future__ import annotations

import argparse
import contextlib
import datetime
import importlib
import io
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import NamedTuple

import install_layout
import tool_cache
import vaultlib
from install_layout import INSTALL_STOP, MISSING_TOOL, VERSION_UNKNOWN


class Command(NamedTuple):
    module: str
    summary: str


COMMANDS: dict[str, Command] = {
    "dnd-ddb": Command("dnd_ddb", "Bring a D&D 5e PC note up to date from D&D Beyond."),
    "dnd-sheet": Command("dnd_sheet", "Report and fill the derived numbers on a D&D 5e PC note."),
    "doctor": Command("doctor", "Check this machine is ready: Python, the skills' version, Node, the publish tool."),
    "fitd-check": Command("fitd_check", "Blades in the Dark scoundrel and crew rules checks."),
    "graph-check": Command("graph_check", "Vault graph queries: orphans, unresolved links, dead ends, backlinks."),
    "gurps-check": Command("gurps_check", "GURPS 4e sheet arithmetic checks."),
    "gurps-skill-default": Command("gurps_skill_default", "Add a GURPS skill to a PC's sheet at its default level."),
    "image": Command("image", "Draw a vault's pictures inside its spending limits."),
    "index-build": Command("index_build", "Derive _meta/index.md from a vault scan."),
    "ingest-images": Command("ingest_images", "File and link vault-ingest image material."),
    "ingest-survey": Command("ingest_survey", "Classify vault-ingest source material."),
    "links": Command("links", "List a vault's broken links by kind, and fix them."),
    "map-new": Command("map_new", "File a map for a place: player picture, GM twin or overlay."),
    "map-split": Command("map_split", "File map pictures found inside notes as maps of their place."),
    "migrate": Command("migrate", "Bring a vault and its site up to the plugin's version."),
    "moments": Command("moments", "A wrap-up's Memorable Moments, as the Story page reads them."),
    "personal": Command("personal_home", "Where the GM's personal reference files live, and what is there."),
    "plan-check": Command("plan_check", "Session Plan conformance checks."),
    "plans-index": Command("plans_index", "Narrative-plan and midwife-adventure discovery."),
    "prop-move": Command("prop_move", "Move a vault's own props into prop notes."),
    "reconcile-promote": Command("reconcile_promote", "Promote a reconciled session: Wrap-Up, index, and the DRAFTs the scan lists."),
    "reconcile-scan": Command("reconcile_scan", "What reconcile counts before it talks to the GM."),
    "relink": Command("relink", "Rename or move a note and rewrite every link to it."),
    "reveal": Command("reveal", "Apply the GM's yes to what a session let the players learn."),
    "reveal-scan": Command("reveal_scan", "What is still hidden in the notes a session touched."),
    "rules-lookup": Command("rules_lookup", "Record-level lookup over the ttrpg-expert systems corpus."),
    "scene-queue": Command("scene_queue", "The prep queue: scenes written ahead and not yet played."),
    "schema-rules": Command("schema_rules", "Canonical vault schema rules and relationship vocabulary."),
    "section": Command("section", "Print one section of a note by heading path."),
    "session-context": Command("session_context", "Session-prep context bundle in one call."),
    "stamp-entities": Command("stamp_entities", "Batch frontmatter writes for the session workflows."),
    "stat-fill": Command("stat_fill", "Write a stock D&D creature's SRD numbers into its note."),
    "tones": Command("tones", "List a vault's stray tone words, and tidy them."),
    "update": Command("update", "Update a vault and its site to the plugin's version, with a plain report."),
    "vault-check": Command("vault_check", "Vault content checks: frontmatter, names, index, drafts and more."),
    "vault-scaffold": Command("vault_scaffold", "Build a new vault's skeleton, or list what one lacks."),
    "vault-search": Command("vault_search", "Ranked vault search."),
    "vault-write": Command("vault_write", "Place text the apprentice wrote into vault notes."),
    "workaround": Command("workaround", "Record the vault's workarounds by the issue each stands in for."),
    "table": Command("", "Run tonight's session from the run sheet: a live page on this computer."),
    "publish": Command("", "Build and deploy the campaign site (runs the publish tool under node)."),
    "tool": Command("", "Download the publish tool (installs without it), or print where it is."),
    "llms": Command("", "The command reference: when to use each command, its flags, an example."),
}

AGENT_NOTE = ("Agents: do not work from --help alone. Run 'gma llms' for the "
              "command reference and when to use each command.")


def _root(with_commands: bool) -> argparse.ArgumentParser:
    """The root parser; `with_commands` adds one subparser per command."""
    root = argparse.ArgumentParser(
        prog="gma",
        description="One entry point for the gm-apprentice vault scripts.\n\n"
                    + AGENT_NOTE,
        formatter_class=argparse.RawDescriptionHelpFormatter)
    root.add_argument("--version", action="store_true",
                      help="print the plugin version")
    if with_commands:
        root.add_subparsers(dest="command", metavar="<command>",
                            help="the command to run; each has its own --help")
    return root


PAGES = Path(__file__).resolve().parent.parent / "gma"


def _publish_parser() -> argparse.ArgumentParser:
    stub = argparse.ArgumentParser(
        prog="gma publish", description=COMMANDS["publish"].summary,
        epilog="Example: gma publish build --site player")
    stub.add_argument("args", nargs=argparse.REMAINDER,
                      help="passed to the publish tool unchanged")
    return stub


def _table_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        prog="gma table",
        description=COMMANDS["table"].summary + " With no Plan open, it "
        "opens the next session from the last Wrap-Up and files it on the "
        "first thing that happens at the table.",
        epilog="Example: gma table <vault>")
    ap.add_argument("vault", help="the campaign vault")
    ap.add_argument("--session", help="the session to run: an index stem or "
                    "path, a Plan path, or a name; none picks the one in "
                    "progress, else the next open one")
    ap.add_argument("--port", type=int, help="the port on this computer "
                    "(default 4322)")
    ap.add_argument("--lan", action="store_true",
                    help="also serve it to the home network, so another "
                    "computer there opens it at the address printed at start")
    ap.add_argument("--no-open", action="store_true", dest="no_open",
                    help="do not open the page in the browser")
    ap.add_argument("--no-flush", action="store_true", dest="no_flush",
                    help="do not flush the PCs' live sheets first")
    return ap


def _llms_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        prog="gma llms", description=COMMANDS["llms"].summary,
        epilog="Example: gma llms relink")
    ap.add_argument("page", nargs="?", metavar="command",
                    help="the command whose page to print; none prints the index")
    return ap


def _llms(args: list[str]) -> int:
    page = _llms_parser().parse_args(args).page
    if page is None:
        path = PAGES / "llms.md"
    else:
        names = sorted(p.stem for p in (PAGES / "llms").glob("*.md"))
        if page not in names:
            print(f"gma llms: no page '{page}'; pages: {', '.join(names)}",
                  file=sys.stderr)
            return 2
        path = PAGES / "llms" / f"{page}.md"
    text = path.read_text(encoding="utf-8").replace(
        "{gma}", f'python3 "{Path(__file__).resolve().as_posix()}"')
    enc = getattr(sys.stdout, "encoding", None) or "utf-8"
    sys.stdout.write(text.encode(enc, "replace").decode(enc))
    return 0


def _tool_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        prog="gma tool", description=COMMANDS["tool"].summary,
        epilog="Example: gma tool install")
    sub = ap.add_subparsers(dest="action", required=True, metavar="<action>",
                            help="install: download and check it now; "
                                 "path: print the tool in use")
    sub.add_parser("install", help="download and check the tool now")
    sub.add_parser("path", help="print the tool in use")
    return ap


def _fetch_tool(timeout: int | None = None) -> Path:
    """Fetch this install's tool release into the cache and point this
    process at it. Raises tool_cache.FetchFailed."""
    version = install_layout.publish_version(install_layout.LAYOUT.shared)
    if version is None:
        raise tool_cache.FetchFailed(
            f"shared/{install_layout.PUBLISH_STAMP} is missing or empty, so "
            "the tool version is unknown")
    tool = tool_cache.fetch(version, timeout=timeout)
    install_layout.LAYOUT = install_layout.LAYOUT._replace(publish_tool=tool)
    vaultlib.adopt_publish_tool(tool)
    return tool


# The automatic fetch runs before a command, maybe at the table: it gives
# up sooner than `gma tool install`, and a failure holds it off a while.
AUTO_FETCH_TIMEOUT = 60


def _ensure_tool() -> None:
    """Before a command: an install without the tool fetches it once. A
    failure warns once and the command runs without it, as it would have."""
    if vaultlib.PUBLISH_TOOL is not None or shutil.which("node") is None:
        return
    version = install_layout.publish_version(install_layout.LAYOUT.shared)
    if version is None or tool_cache.failed_recently(version):
        return
    try:
        _fetch_tool(timeout=AUTO_FETCH_TIMEOUT)
    except tool_cache.FetchFailed as e:
        tool_cache.note_failure(version)
        cmd = vaultlib.terminal_command("tool", "install")
        fix = (f"ask the GM to allow `{cmd}` outside the sandbox"
               if e.outside
               else f"run `{cmd}` with network access"
               if "could not download" in e.reason
               else f"run `{cmd}` to try again")
        print(f"gma: warning: could not install the publish tool ({e.reason}); "
              f"{fix}", file=sys.stderr)


def _tool(args: list[str]) -> int:
    action = _tool_parser().parse_args(args).action
    if action == "install":
        try:
            tool = (vaultlib.PUBLISH_TOOL if vaultlib.PUBLISH_TOOL is not None
                    else _fetch_tool())
        except tool_cache.FetchFailed as e:
            if e.outside:
                print(f"gma tool: could not save the publish tool: {e.reason}. "
                      + tool_cache.OUTSIDE_STOP, file=sys.stderr)
            else:
                print(f"gma tool: could not download the publish tool: {e.reason}. "
                      + INSTALL_STOP, file=sys.stderr)
            return 1
        print(tool)
        return 0
    if vaultlib.PUBLISH_TOOL is None:
        print("gma tool: " + MISSING_TOOL, file=sys.stderr)
        return 1
    print(vaultlib.PUBLISH_TOOL)
    return 0


BUILTINS = {"publish": _publish_parser, "llms": _llms_parser,
            "tool": _tool_parser, "table": _table_parser}


def _load(name: str) -> argparse.ArgumentParser:
    # Same mechanism as dispatch: build under argv[0] = "gma <name>".
    saved = sys.argv[0]
    sys.argv[0] = f"gma {name}"
    try:
        module = importlib.import_module(COMMANDS[name].module)
        parser: argparse.ArgumentParser = module.build_parser()
    finally:
        sys.argv[0] = saved
    return parser


def _subparsers(root: argparse.ArgumentParser) -> argparse._SubParsersAction:
    for action in root._actions:
        if isinstance(action, argparse._SubParsersAction):
            return action
    raise RuntimeError("root has no subcommands")


def full_tree() -> argparse.ArgumentParser:
    """The root parser with one subparser per command (imports every module)."""
    root = _root(True)
    sub = _subparsers(root)
    for name, cmd in COMMANDS.items():
        if cmd.module:
            # The script's own parser, whole (options, nested commands).
            sub.choices[name] = _load(name)
        else:
            sub.choices[name] = BUILTINS[name]()
        sub._choices_actions.append(
            sub._ChoicesPseudoAction(name, (), cmd.summary))
    return root


def _site_pin_spec(tool: Path, args: list[str]) -> str:
    """What the site's package.json pins, as `update-pin --check --json`
    reports it ("" when it does not say)."""
    asked = [a for a in args if a not in ("--check", "--json")]
    try:
        done = subprocess.run(["node", str(tool), *asked, "--check", "--json"],
                              capture_output=True, text=True, timeout=120)
        spec = json.loads(done.stdout).get("spec")
    except (OSError, subprocess.TimeoutExpired, ValueError, AttributeError):
        return ""
    return spec if isinstance(spec, str) else ""


class StampMissing(Exception):
    pass


def _door_args(tool: Path, args: list[str]) -> list[str]:
    """`update-pin` with no --tag repoints at the plugin's cache. An install
    without the plugin has none, and a site already on a release tarball
    is left alone by it: both pin the release these skills go with
    instead, as `gma update` does (migrate_site._door_check). A `--check`
    asks about that same release. Raises StampMissing."""
    if (not args or args[0] != "update-pin"
            or any(a in ("--tag", "-h", "--help")
                   or a.startswith("--tag=") for a in args[1:])):
        return args
    layout = install_layout.LAYOUT
    if layout.door_owns_tool and not install_layout.TARBALL_PIN.match(
            _site_pin_spec(tool, args).replace("\\", "/")):
        return args
    version = install_layout.publish_version(layout.shared)
    if version is None:
        raise StampMissing
    return [*args, "--tag", f"publish-v{version}"]


# Windows cannot replace a process with node, so gma stays up as node's parent.
# Stopping gma then ends only gma and leaves node serving. A Job Object with
# kill-on-close ties the child to gma: Windows ends it when the last handle to
# the job closes, which happens when gma dies, however it was stopped.
_JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9
_JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000


def _job_limit_type() -> type:
    """JOBOBJECT_EXTENDED_LIMIT_INFORMATION as a ctypes structure, laid out
    as winnt.h has it. Fixed-width types stand in for DWORD and LARGE_INTEGER,
    so the layout reads the same off Windows."""
    import ctypes

    class IoCounters(ctypes.Structure):
        _fields_ = [(n, ctypes.c_uint64) for n in (
            "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
            "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

    class BasicLimits(ctypes.Structure):
        _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64),
                    ("PerJobUserTimeLimit", ctypes.c_int64),
                    ("LimitFlags", ctypes.c_uint32),
                    ("MinimumWorkingSetSize", ctypes.c_size_t),
                    ("MaximumWorkingSetSize", ctypes.c_size_t),
                    ("ActiveProcessLimit", ctypes.c_uint32),
                    ("Affinity", ctypes.c_size_t),
                    ("PriorityClass", ctypes.c_uint32),
                    ("SchedulingClass", ctypes.c_uint32)]

    class ExtendedLimits(ctypes.Structure):
        _fields_ = [("BasicLimitInformation", BasicLimits),
                    ("IoInfo", IoCounters),
                    ("ProcessMemoryLimit", ctypes.c_size_t),
                    ("JobMemoryLimit", ctypes.c_size_t),
                    ("PeakProcessMemoryUsed", ctypes.c_size_t),
                    ("PeakJobMemoryUsed", ctypes.c_size_t)]

    return ExtendedLimits


def _kill_on_close_job(child_handle: int) -> int | None:
    """Put the process with this handle in a new Job Object that kills it when
    gma's handle to the job closes. Returns the job handle, which gma keeps
    open until the child is done; None when Windows would not do it (then the
    child runs as it always did). Windows only."""
    import ctypes
    from ctypes import wintypes
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)  # type: ignore[attr-defined]
    kernel32.CreateJobObjectW.restype = wintypes.HANDLE
    kernel32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    kernel32.SetInformationJobObject.argtypes = [
        wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, ctypes.c_uint32]
    kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    job = kernel32.CreateJobObjectW(None, None)
    if not job:
        return None
    try:
        limits = _job_limit_type()()
        limits.BasicLimitInformation.LimitFlags = _JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (not kernel32.SetInformationJobObject(
                job, _JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
                ctypes.byref(limits), ctypes.sizeof(limits))
                or not kernel32.AssignProcessToJobObject(job, child_handle)):
            kernel32.CloseHandle(job)
            return None
    except BaseException:
        kernel32.CloseHandle(job)   # an interrupt mid-setup must not leak the job
        raise
    return int(job)


def _close_job(job: int) -> None:
    import ctypes
    ctypes.WinDLL("kernel32").CloseHandle(ctypes.c_void_p(job))  # type: ignore[attr-defined]


# How long gma waits, after Ctrl+C, for node to save and exit by itself.
_INTERRUPT_GRACE_S = 5.0


def _call_tied_to_gma(cmd: list[str]) -> int:
    """`subprocess.call(cmd)` on Windows, with the child dying when gma does.

    Ctrl+C reaches node as well as gma: node saves and exits, so gma waits
    for it (up to `_INTERRUPT_GRACE_S`) and returns its code, with no
    traceback. A child still running then is ended."""
    proc = subprocess.Popen(cmd)
    job = None
    try:
        try:
            job = _kill_on_close_job(int(proc._handle))  # type: ignore[attr-defined]
        except (OSError, AttributeError, ValueError):
            job = None   # the child runs untied, as before
        return proc.wait()
    except KeyboardInterrupt:
        try:
            return proc.wait(timeout=_INTERRUPT_GRACE_S)
        except (subprocess.TimeoutExpired, KeyboardInterrupt):
            proc.kill()
            return proc.wait()
    except BaseException:
        proc.kill()   # anything else that stops gma ends its child too
        proc.wait()
        raise
    finally:
        if job is not None:
            _close_job(job)


def _runs_apart(args: list[str]) -> bool:
    """True for `serve --background`, `--status` and `--stop`: they start or
    find a server that belongs to no terminal (#883). On Windows a child of
    gma's kill-on-close job stays in it, and so would the server node starts,
    so these run outside the job; each one returns as soon as it is done."""
    return bool(args) and args[0] == "serve" and any(
        a in ("--background", "--status", "--stop") for a in args)


def _run_tool(tool: Path, args: list[str]) -> int:
    cmd = ["node", str(tool), *args]
    try:
        if os.name != "nt":
            # Replace this process, so a killed `serve` in a terminal takes
            # Node with it instead of leaving it orphaned.
            os.execvp("node", cmd)
        code = subprocess.call(cmd) if _runs_apart(args) else _call_tied_to_gma(cmd)
        # A signal death comes back negative; exit codes are 0..255.
        return code if 0 <= code <= 255 else 1
    except OSError:
        print("gma: publish needs node on the PATH", file=sys.stderr)
        return 1


def _first_line(text: str) -> str:
    """The first line with words on it, or ''."""
    return next((line.strip() for line in text.splitlines() if line.strip()), "")


def _table_pick(tool: Path, vault: str, flags: list[str]) -> dict[str, object] | None:
    """Ask the tool which session to run (it also checks the port). The
    answer, or None after printing why there is none. Nothing is served or
    filed here."""
    try:
        done = subprocess.run(
            ["node", str(tool), "table", vault, "--pick", "--json", *flags],
            capture_output=True, text=True, encoding="utf-8")
    except OSError:
        print("gma table: needs node on the PATH", file=sys.stderr)
        return None
    answer: object = None
    for line in reversed(done.stdout.strip().splitlines()):
        try:
            answer = json.loads(line)
        except ValueError:
            continue
        break
    if isinstance(answer, dict) and answer.get("ok") is True and done.returncode == 0:
        return answer
    if isinstance(answer, dict) and isinstance(answer.get("error"), str):
        why = answer["error"]
    else:
        why = (done.stderr.strip() or done.stdout.strip()
               or f"the publish tool stopped with exit {done.returncode}")
    print(f"gma table: {why}", file=sys.stderr)
    return None


def _table_log_command(vault: str, index: str) -> list[str]:
    """The command that files a session's Table Log. The run sheet runs it on
    the first thing that happens at the table, not on open (#855): a look
    before game night leaves nothing and never puts the session in play."""
    return [sys.executable, str(Path(__file__).resolve()), "vault-write",
            os.path.abspath(vault), "table-log-new", "--session", index,
            "--created-by", "run-sheet", "--write"]


def _threads_command(vault: str) -> list[str]:
    """The command whose JSON is the vault's open threads, for the run
    sheet's Threads section (#919): the same list session-prep reads."""
    return [sys.executable, str(Path(__file__).resolve()), "session-context",
            os.path.abspath(vault), "--threads", "--json"]


def _table_file_command(vault: str, number: object, chapter: object) -> dict[str, object]:
    """The command that files a session not in the vault yet, with its Table
    Log, as one batch. The run sheet adds `--title` and `--play-date` when
    it runs it (`takesTitle`): the GM may still be naming the session."""
    cmd = [sys.executable, str(Path(__file__).resolve()), "table-file",
           os.path.abspath(vault), "--number", str(number)]
    if isinstance(chapter, str) and chapter:
        cmd += ["--chapter", Path(chapter).stem]
    return {"cmd": cmd, "takesTitle": True}


def _weapons_args() -> list[str]:
    """The GURPS weapon list the run sheet's weapon search reads (#917): the
    skills' own copy, wherever this install keeps them, so a publish tool
    fetched into the cache finds it too. None when this install has none."""
    found = (install_layout.LAYOUT.shared.parent / "ttrpg-expert" / "systems"
             / "gurps-4e" / "equipment-weapons.md")
    return ["--weapons", str(found)] if found.is_file() else []


def _table(args: list[str]) -> int:
    """The run sheet: the tool picks the session and checks the port, then
    serves with the party, and with the command that files a missing Table
    Log (and, for a session not in the vault yet, the session) on the first
    thing that happens at the table."""
    opts = _table_parser().parse_args(args)
    tool = vaultlib.PUBLISH_TOOL
    if tool is None:
        print("gma table: " + MISSING_TOOL, file=sys.stderr)
        return 1
    port = ["--port", str(opts.port)] if opts.port is not None else []
    if opts.lan:   # the port is checked, and served, on every address
        port.append("--lan")
    asked = ["--session", opts.session] if opts.session else []
    picked = _table_pick(tool, opts.vault, [*asked, *port])
    if picked is None:
        return 1
    index = picked.get("index")
    file_log: object
    if isinstance(index, str) and index:
        file_log = _table_log_command(opts.vault, index)
    else:   # not filed yet: no --session, the tool picks the same one again
        file_log = _table_file_command(opts.vault, picked.get("number"),
                                       picked.get("chapter"))
    import vault_check
    party = [row.split("\t")[1] for row in
             vault_check.list_active_pcs(Path(opts.vault))]
    sys.stdout.flush()   # posix replaces this process next: nothing may be left buffered
    # one JSON array: a PC note named like "[Guest] Mira.md" is then a path, never read as JSON
    return _run_tool(tool, [
        "table", opts.vault,
        *(["--session", index] if isinstance(index, str) and index else []),
        *(["--party", json.dumps(party)] if party else []), *port,
        *(["--file-log", json.dumps(file_log)] if not picked.get("tableLog") else []),
        "--threads-cmd", json.dumps(_threads_command(opts.vault)),
        *_weapons_args(),
        *(["--no-open"] if opts.no_open else []),
        *(["--no-flush"] if opts.no_flush else [])])


MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun",
          "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _date_title(play_date: str) -> str:
    """'29 Nov 2026': the title of a session whose own title the vault can't
    hold. Not strftime: %b follows the locale."""
    try:
        d = datetime.date.fromisoformat(play_date)
    except ValueError:
        return play_date
    return f"{d.day} {MONTHS[d.month - 1]} {d.year}"


def _table_file(args: list[str]) -> int:
    """Hidden: file a session not in the vault yet, with its Table Log, as
    one `vault-write batch`. The run sheet runs it on the first thing that
    happens at the table (#855); `gma table` hands over the command. Prints
    the batch's rows, the index's first; exit 1 with the refusal's first
    line and nothing written."""
    ap = argparse.ArgumentParser(
        prog="gma table-file", description=_table_file.__doc__)
    ap.add_argument("vault")
    ap.add_argument("--number", type=int, required=True)
    ap.add_argument("--chapter")
    ap.add_argument("--title", required=True)
    ap.add_argument("--play-date", required=True, dest="play_date")
    # the index prep filed for tonight since the sheet opened, in any
    # chapter (#894): the Table Log is filed beside it, and no index is made
    ap.add_argument("--beside")
    opts = ap.parse_args(args)
    import vault_write
    import vw_batch

    def refuse(why: str) -> int:
        print(f"ERROR\t\t\t{why}")
        return 1

    def batch(blocks: list[str]) -> tuple[int, list[str]]:
        """Run the blocks as one batch with --write; the rows it printed."""
        with tempfile.TemporaryDirectory(prefix="gma-table-file-") as tmp:
            file = Path(tmp) / "batch.txt"
            file.write_text("".join(blocks), encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = vw_batch.run(argparse.Namespace(
                    vault=Path(opts.vault), file=[str(file)], write=True,
                    skip=None, only=None, wrapup=None))
        return code, out.getvalue().splitlines()

    title = " ".join(opts.title.split())
    if not title or vault_write.BAD_NAME_RE.search(title):
        title = _date_title(opts.play_date)   # a refusal files under the date (D8)
    stem = f"Session {opts.number:02d} - {title}"
    log = (f"=== table-log-new --session {{session}} --play-date "
           f"{shlex.quote(opts.play_date)} --created-by run-sheet\n")
    new = ("=== session-new --number " + str(opts.number)
           + f" --title={shlex.quote(title)} --play-date {shlex.quote(opts.play_date)}"
           + (f" --chapter {shlex.quote(opts.chapter)}" if opts.chapter else "")
           + " --upcoming --created-by manual\n")
    beside = None
    if opts.beside:
        beside = opts.beside.replace("\\", "/")
        if not (Path(opts.vault) / beside).is_file():
            return refuse(f"no index at {beside} to file the Table Log beside")
        code, lines = batch([log.format(session=shlex.quote(beside))])
    else:
        code, lines = batch([new, log.format(session=shlex.quote(stem))])
        for line in lines:
            m = re.match(r"ERROR\t\t\t.*already has an index: (.+?\.md);", line)
            if m:   # prep filed it between the look and the batch: file beside it
                beside = m.group(1)
        if code != 0 and beside:
            code, lines = batch([log.format(session=shlex.quote(beside))])
    rows = [ln for ln in lines if ln and not ln.startswith("## ")]
    if code != 0:
        error = next((ln for ln in rows if ln.startswith("ERROR")), None)
        return refuse(error.split("\t", 3)[-1].splitlines()[0] if error
                      else "the batch was refused")
    # the index first, on both paths: the row the server reads its path from
    def is_index(ln: str) -> bool:
        verb, _, rest = ln.partition("\t")
        path = rest.split("\t")[0]
        if beside:
            return path == beside
        return verb == "CREATED" and (path == f"{stem}.md" or path.endswith(f"/{stem}.md"))
    rows.sort(key=lambda ln: not is_index(ln))
    print("\n".join(rows))
    return 0


def _publish(args: list[str]) -> int:
    if args and args[0] == "table":
        return _table(args[1:])
    tool = vaultlib.PUBLISH_TOOL
    if tool is None:
        print("gma: " + MISSING_TOOL, file=sys.stderr)
        return 1
    try:
        args = _door_args(tool, args)
    except StampMissing:
        print(f"gma: shared/{install_layout.PUBLISH_STAMP} is missing or "
              "unreadable, so the tool release these skills go with is "
              "unknown and the site cannot be repinned. "
              + install_layout.INSTALL_STOP, file=sys.stderr)
        return 1
    if (args and args[0] == "update-pin" and "--check" not in args
            and any(a == "--tag" or a.startswith("--tag=") for a in args)):
        # A tagged repin downloads the release with Node's own fetch.
        old = tool_cache.node_too_old("node")
        if old is not None:
            print(f"gma: {tool_cache.node_upgrade(old)}, then run this again.",
                  file=sys.stderr)
            return 1
    return _run_tool(tool, args)


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    # Node's fetch uses a sandbox's HTTPS_PROXY only when asked: the tool
    # download, `update-pin --tag` and every other Node child.
    os.environ.setdefault("NODE_USE_ENV_PROXY", "1")
    if not args or args[0] in ("-h", "--help"):
        # Help lists every command with its summary; the table is enough,
        # so no script's own parser is built.
        root = _root(True)
        sub = _subparsers(root)
        for name, cmd in COMMANDS.items():
            sub.add_parser(name, help=cmd.summary)
        root.print_help()
        return 0
    if args[0] == "--version":
        if len(args) > 1:
            print(f"gma: --version takes no arguments, got '{args[1]}'",
                  file=sys.stderr)
            return 2
        found = vaultlib.plugin_version()
        if found is None:
            print("gma: " + VERSION_UNKNOWN, file=sys.stderr)
            return 1
        print(found[0])
        return 0
    name, rest = args[0], args[1:]
    if name == "table-file":   # hidden: the run sheet runs it, no one types it
        return _table_file(rest)
    if name not in COMMANDS:
        print(f"gma: unknown command '{name}'; run 'gma llms'", file=sys.stderr)
        return 2
    if name == "llms":
        return _llms(rest)
    if name == "tool":
        return _tool(rest)
    if name == "publish" or (name not in ("doctor", "personal") and not any(a in ("-h", "--help") for a in rest)):
        # A Python command's help needs no tool, so no wait on a download;
        # nor does doctor, which reports what is installed and changes nothing,
        # nor personal, which only copies and lists the GM's own files.
        _ensure_tool()
    if name == "publish":
        return _publish(rest)
    if name == "table":
        return _table(rest)
    module = importlib.import_module(COMMANDS[name].module)
    # argparse derives its default prog from sys.argv[0], so usage and error
    # lines read `gma <name> ...` at every depth.
    saved = sys.argv[0]
    sys.argv[0] = f"gma {name}"
    try:
        result: int | None = module.main(rest)
    finally:
        sys.argv[0] = saved
    return result or 0


if __name__ == "__main__":
    sys.exit(main())
