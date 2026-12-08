"""image_jobs.py: planning pictures (the real settings, a real small vault)."""

import json
import os
import shutil
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent
                       / "skills" / "shared" / "scripts"))

import image_codex  # noqa: E402
import image_jobs  # noqa: E402
import image_keys  # noqa: E402
import tool_cache  # noqa: E402
import vaultlib  # noqa: E402

TODAY = date(2026, 11, 9)
SECRET = "sk-job-secret-text"
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
GUIDE = ("---\ntype: meta\n---\n# Image Guidance\n"
         "## Direction\nShow the worst moment.\n"
         "## Always\nRegency, 1814.\n"
         "## Blocks\n### Oil\nDark oil painting.\n")
RECAP = ("---\ntype: session_wrap\ncanon_status: canon\nsession: 3\n---\n"
         "# Session 03 Wrap-Up\n## Narrative Recap\n"
         "The party arrived at the mill.\n\n"
         "The miller said nothing at first.\n\n"
         "The miller then spoke.\n\n## Other\nText.\n")


def note(kind, extra=""):
    return f"---\ntype: {kind}\n{extra}---\n# Body\n"


@pytest.fixture(autouse=True)
def _clean(monkeypatch, tmp_path):
    vaultlib.forget_settings(None)
    for v in ("GEMINI_API_KEY", "GOOGLE_API_KEY"):
        monkeypatch.delenv(v, raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", SECRET)
    monkeypatch.setenv("GMA_CONFIG", str(tmp_path / "cfg"))
    monkeypatch.setattr(sys, "platform", "linux")

    def boom(*a, **k):
        raise AssertionError("the real keychain was touched")
    monkeypatch.setattr(image_keys, "RUN", boom)
    yield
    vaultlib.forget_settings(None)


def build(tmp_path, config=None, guide=GUIDE):
    vault = tmp_path / "vault"
    (vault / "_meta").mkdir(parents=True)
    body = config if config is not None else (
        "vault:\n  images:\n    service: gemini\n"
        "    model: gemini-nano-banana-2.1\n")
    (vault / "_meta" / "vault-config.yaml").write_text(
        "version: 1\n" + body, encoding="utf-8")
    files = {
        "NPCs/Anselm.md": note("npc"),
        "NPCs/Maître Anselme Godinot.md": note("npc"),
        "NPCs/Marta.md": note("npc", "portrait: _attachments/characters/marta.png\n"),
        "NPCs/Ghost.md": note("npc", "portrait: _attachments/characters/ghost.png\n"),
        "NPCs/Bad.md": note("npc", "portrait: _attachments/characters/bad.txt\n"),
        "NPCs/Big.md": note("npc", "portrait: _attachments/characters/big.png\n"),
        "PCs/Six.md": note("pc"),
        "Locations/Mill.md": note("location"),
        "Overview.md": note("campaign_overview"),
        "Sessions/Session 03 Wrap-Up.md": RECAP,
    }
    if guide is not None:
        files["_Campaign/Image_Guidance.md"] = guide
    for rel, text in files.items():
        p = vault / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    att = vault / "_attachments" / "characters"
    att.mkdir(parents=True)
    (att / "marta.png").write_bytes(PNG)
    (att / "bad.txt").write_bytes(b"not a picture")
    (att / "big.png").write_bytes(PNG + b"0" * (5 * 1024 * 1024))
    return vault


def add_people(vault, count, kind="npc", prefix="Extra"):
    """`count` notes of `kind`, each with a real portrait; returns names."""
    names = []
    for i in range(count):
        name = f"{prefix}{i}"
        (vault / "NPCs" / f"{name}.md").write_text(
            note(kind, f"portrait: _attachments/characters/{name}.png\n"),
            encoding="utf-8")
        (vault / "_attachments" / "characters" / f"{name}.png").write_bytes(PNG)
        names.append(name)
    return names


def one(vault, req, unprompted=False):
    job = image_jobs.plan(vault, [req], unprompted, TODAY)
    return job, job.entries[0]


def said(e):
    return " | ".join(e.said)


# --- one test per rule ---------------------------------------------------

def test_rule_1_nothing_chosen_stops_and_asks(tmp_path):
    v = build(tmp_path, config="")
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.plan(v, [{"for": "Anselm", "subject": "x"}], False, TODAY)
    assert str(err.value) == image_jobs.CHOOSE


def test_rule_1_service_chosen_without_a_model_stops(tmp_path):
    v = build(tmp_path, config="vault:\n  images:\n    source: service\n")
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.plan(v, [{"for": "Anselm", "subject": "x"}], False, TODAY)
    assert str(err.value) == ("Choose a picture service and model first: gma "
                              "publish settings set vault.images.service gemini …")


def test_rule_2_no_key_stops(tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY")
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.plan(build(tmp_path), [{"for": "Anselm", "subject": "x"}],
                        False, TODAY)
    assert str(err.value) == ("No key found for gemini. Run in your own "
                              "terminal: " + vaultlib.terminal_command("image", "key", "gemini"))


def test_rule_3_unpriced_stops_unless_allowed(tmp_path):
    cfg = "vault:\n  images:\n    service: gemini\n    model: mystery\n"
    v = build(tmp_path, config=cfg)
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.plan(v, [{"for": "Anselm", "subject": "x"}], False, TODAY)
    assert str(err.value).startswith(
        "The apprentice does not know what mystery costs, so it cannot limit "
        "spending on it:")
    assert str(err.value).endswith(
        "gma publish settings set vault.images.price <cents>")


def test_rule_4_unprompted_off_stops_everything(tmp_path):
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.plan(build(tmp_path), [{"for": "Anselm", "subject": "x"}],
                        True, TODAY)
    assert "drawing without asking is off for this vault" in str(err.value).lower()


def test_rule_4_unprompted_refuses_a_pc_and_unlisted_kinds(tmp_path):
    cfg = ("vault:\n  images:\n    service: gemini\n"
           "    model: gemini-nano-banana-2.1\n    auto: true\n"
           "    kinds: [npc]\n")
    v = build(tmp_path, config=cfg)
    job = image_jobs.plan(v, [{"for": "Six", "subject": "x"},
                              {"for": "Mill", "subject": "x"},
                              {"for": "Anselm", "subject": "x"}], True, TODAY)
    pc, loc, npc = job.entries
    assert pc.status == "refused"
    assert "a player's character is drawn only when asked for" in said(pc)
    assert loc.status == "refused" and "location" in said(loc)
    assert npc.status == "planned"


def test_a_pc_is_drawn_when_asked(tmp_path):
    job, e = one(build(tmp_path), {"for": "Six", "subject": "x"})
    assert e.status == "planned" and e.shape == "3:4"


def test_rule_5_existing_portrait_or_file_refuses_unless_replace(tmp_path):
    v = build(tmp_path)
    (v / "_attachments" / "characters" / "anselm.jpg").write_bytes(b"x")
    job = image_jobs.plan(v, [
        {"for": "Marta", "subject": "x"},
        {"for": "Anselm", "subject": "x"},
        {"for": "Marta", "subject": "x", "replace": True},
        {"for": "Anselm", "subject": "x", "replace": True}], False, TODAY)
    a, b, c, d = job.entries
    assert a.status == b.status == "refused"
    assert "it already has a picture" in said(a)
    assert "it already has a picture" in said(b)
    assert c.status == d.status == "planned" and c.replace


def test_rule_6_scene_after_must_match_exactly_one_paragraph(tmp_path):
    v = build(tmp_path)
    base = {"for": "Session 03 Wrap-Up", "subject": "the mill", "name": "mill"}
    job = image_jobs.plan(v, [
        {**base, "after": "The miller said"},
        {**base, "after": "The miller"},
        {**base, "after": "Nobody"}], False, TODAY)
    ok, many, none = job.entries
    assert ok.status == "planned" and ok.kind == "scene" and ok.shape == "16:9"
    assert ok.dest == "_attachments/scenes/session-03-mill"
    assert many.status == "refused" and "2 paragraphs" in said(many)
    assert none.status == "refused" and "no paragraph" in said(none)


def test_rule_6_recap_title_may_be_just_recap(tmp_path):
    v = build(tmp_path)
    p = v / "Sessions" / "Session 03 Wrap-Up.md"
    p.write_text(RECAP.replace("## Narrative Recap", "## recap"), encoding="utf-8")
    _, e = one(v, {"for": "Session 03 Wrap-Up", "subject": "s", "name": "m",
                   "after": "The party"})
    assert e.status == "planned"


SESSION_RECAP = ("---\ntype: session\nstatus: {status}\n{docs}---\n"
                 "# Session 01\n## Narrative Recap\n"
                 "The party reached the mill at dusk.\n\n"
                 "Nobody slept.\n")


def session_note(v, status="played", docs=""):
    # Its own folder: the fixture's Session 03 Wrap-Up is the only Wrap-Up in Sessions/,
    # and links no session note, so beside it the Story page would show its recap.
    p = v / "Played" / "Session 01.md"
    p.parent.mkdir(exist_ok=True)
    p.write_text(SESSION_RECAP.format(status=status, docs=docs), encoding="utf-8")
    return {"for": "Session 01", "subject": "the mill at dusk", "name": "mill",
            "after": "The party reached"}


def test_a_played_session_with_its_own_recap_takes_a_scene_picture(tmp_path):
    # #837: early sessions keep their recap in the session note, with no Wrap-Up.
    v = build(tmp_path)
    _, e = one(v, session_note(v))
    assert e.status == "planned", said(e)
    assert e.kind == "scene" and e.shape == "16:9"
    assert e.note == "Played/Session 01.md"
    assert e.dest.startswith("_attachments/scenes/")


def test_a_session_not_yet_played_is_refused(tmp_path):
    v = build(tmp_path)
    _, e = one(v, session_note(v, status="planned"))
    assert e.status == "refused" and "not played yet" in said(e)


def test_a_session_with_a_wrap_up_points_at_the_wrap_up(tmp_path):
    v = build(tmp_path)
    req = session_note(v, docs='documents:\n  wrap_up: "[[Session 03 Wrap-Up]]"\n')
    _, e = one(v, req)
    assert e.status == "refused" and "has a Wrap-Up" in said(e)
    assert "Session 03 Wrap-Up" in said(e)


def test_a_wrap_up_that_names_the_session_counts_too(tmp_path):
    # As the Story page pairs them: a Wrap-Up's own `session:` link back.
    v = build(tmp_path)
    req = session_note(v)
    (v / "Sessions" / "Session 01 Wrap-Up.md").write_text(
        RECAP.replace("session: 3", 'session: "[[Session 01]]"'), encoding="utf-8")
    _, e = one(v, req)
    assert e.status == "refused" and "Session 01 Wrap-Up" in said(e)


def test_the_one_unlinked_wrap_up_in_the_session_folder_counts(tmp_path):
    v = build(tmp_path)
    (v / "Sessions" / "S1").mkdir()
    (v / "Sessions" / "S1" / "Session 01.md").write_text(
        SESSION_RECAP.format(status="played", docs=""), encoding="utf-8")
    (v / "Sessions" / "S1" / "Wrap.md").write_text(
        RECAP.replace("session: 3\n", ""), encoding="utf-8")
    _, e = one(v, {"for": "Sessions/S1/Session 01.md", "subject": "s",
                   "name": "m", "after": "The party reached"})
    assert e.status == "refused" and "Sessions/S1/Wrap.md" in said(e)


def _s1_with_wrap(v, wrap_session_line):
    (v / "Sessions" / "S1").mkdir()
    (v / "Sessions" / "S1" / "Session 01.md").write_text(
        SESSION_RECAP.format(status="played", docs=""), encoding="utf-8")
    (v / "Sessions" / "S1" / "Wrap.md").write_text(
        RECAP.replace("session: 3\n", wrap_session_line), encoding="utf-8")
    return {"for": "Sessions/S1/Session 01.md", "subject": "s", "name": "m",
            "after": "The party reached"}


def test_the_folder_wrap_up_whose_session_names_no_note_still_counts(tmp_path):
    # The publisher reads a `session:` naming no session note (a bare number, as
    # older Canticle Wrap-Ups have) as no link, so the Story page shows this one.
    v = build(tmp_path)
    _, e = one(v, _s1_with_wrap(v, "session: 3\n"))
    assert e.status == "refused" and "Sessions/S1/Wrap.md" in said(e)


def test_the_folder_wrap_up_linked_to_another_session_does_not_count(tmp_path):
    v = build(tmp_path)
    (v / "Sessions" / "Session 02.md").write_text(
        SESSION_RECAP.format(status="played", docs=""), encoding="utf-8")
    _, e = one(v, _s1_with_wrap(v, 'session: "[[Session 02]]"\n'))
    assert e.status == "planned", said(e)


def test_the_folder_wrap_up_another_session_claims_does_not_count(tmp_path):
    v = build(tmp_path)
    (v / "Sessions" / "Session 02.md").write_text(SESSION_RECAP.format(
        status="played", docs='documents:\n  wrap_up: "[[Wrap]]"\n'), encoding="utf-8")
    _, e = one(v, _s1_with_wrap(v, ""))
    assert e.status == "planned", said(e)


def test_a_session_whose_wrap_up_is_not_written_yet_uses_its_own_recap(tmp_path):
    v = build(tmp_path)
    _, e = one(v, session_note(v, docs='documents:\n  wrap_up: "[[Session 01 Wrap-Up]]"\n'))
    assert e.status == "planned", said(e)


def test_a_session_with_no_recap_is_refused_plainly(tmp_path):
    v = build(tmp_path)
    (v / "Played").mkdir()
    (v / "Played" / "Session 01.md").write_text(note("session", "status: played\n"), encoding="utf-8")
    _, e = one(v, {"for": "Session 01", "subject": "s", "name": "m", "after": "x"})
    assert e.status == "refused" and "no Narrative Recap section" in said(e)
    assert "not supported yet" not in said(e)


PREP_SCENE = ("---\ntype: scene\nstatus: planned\n---\n# The Duel\n"
              "## Beats\nThe seconds pace out the ground.\n\n"
              "**Show the players:** the lawn at dawn.\n\n"
              "## GM Notes\nThe pistols are loaded.\n")


def test_a_prep_scene_takes_a_picture_after_its_show_the_players_line(tmp_path):
    # #993: a planned scene has no recap; its body is read whole.
    v = build(tmp_path)
    (v / "Scenes").mkdir()
    (v / "Scenes" / "Scene_The_Duel.md").write_text(PREP_SCENE, encoding="utf-8")
    _, e = one(v, {"for": "Scene_The_Duel", "subject": "s", "name": "lawn",
                   "after": "**Show the players:**"})
    assert e.status == "planned", said(e)
    assert e.kind == "scene"


def test_a_prep_scene_still_needs_after_to_match_one_paragraph(tmp_path):
    v = build(tmp_path)
    (v / "Scenes").mkdir()
    (v / "Scenes" / "Scene_The_Duel.md").write_text(PREP_SCENE, encoding="utf-8")
    _, e = one(v, {"for": "Scene_The_Duel", "subject": "s", "name": "lawn",
                   "after": "Nothing like this"})
    assert e.status == "refused" and "match no paragraph" in said(e)


def test_rule_7_references_are_dropped_with_a_line(tmp_path):
    v = build(tmp_path)
    _, e = one(v, {"for": "Anselm", "subject": "x",
                   "shows": ["Ghost", "Bad", "Big", "Nobody"]})
    assert e.status == "planned" and e.refs == []
    assert len(e.said) == 4


def test_rule_8_over_the_attempt_limit_is_refused(tmp_path):
    cfg = ("vault:\n  images:\n    service: gemini\n    model: x\n"
           "    price: 9\n    attempt_limit: 5\n")
    _, e = one(build(tmp_path, config=cfg), {"for": "Anselm", "subject": "x"})
    assert e.status == "refused" and "over the limit for one attempt" in said(e)


def test_rule_8_references_are_dropped_to_fit(tmp_path):
    cfg = ("vault:\n  images:\n    service: gemini\n    thinking: false\n"
           "    model: gemini-nano-banana-2.1\n    attempt_limit: 4.5\n")
    v = build(tmp_path, config=cfg)
    add_people(v, 2, "item")
    _, e = one(v, {"for": "Anselm", "subject": "x",
                   "shows": ["Marta", "Extra0", "Extra1"]})
    assert e.status == "planned"
    assert len(e.refs) < 3 and "dropped" in said(e)
    assert e.estimate is not None and e.estimate <= 4.5


def test_thinking_on_plans_the_higher_estimate(tmp_path):
    base = ("vault:\n  images:\n    service: gemini\n"
            "    model: gemini-nano-banana-2.1\n    attempt_limit: 7\n")
    _, off = one(build(tmp_path / "a", config=base + "    thinking: false\n"),
                 {"for": "Anselm", "subject": "x"})
    _, on = one(build(tmp_path / "b", config=base + "    thinking: true\n"),
                {"for": "Anselm", "subject": "x"})
    assert off.estimate is not None and on.estimate is not None
    assert on.estimate > off.estimate
    # a vault that says nothing draws with thinking on
    _, unsaid = one(build(tmp_path / "c", config=base),
                    {"for": "Anselm", "subject": "x"})
    assert unsaid.estimate == on.estimate


def test_dropped_references_say_why_when_thinking_is_on(tmp_path):
    base = ("vault:\n  images:\n    service: gemini\n"
            "    model: gemini-nano-banana-2.1\n")
    on_base = base + "    attempt_limit: 6.1\n"
    shows = {"for": "Anselm", "subject": "x", "shows": ["Marta"]}
    _, on = one(build(tmp_path / "a", config=on_base + "    thinking: true\n"), shows)
    assert on.refs == [] and "dropped 1 reference" in said(on)
    assert said(on).endswith(
        " Thinking is on, which costs more: raise the limit for one attempt "
        "or turn thinking off to keep likenesses.")
    cfg = base + "    attempt_limit: 4.2\n    thinking: false\n"
    _, off = one(build(tmp_path / "b", config=cfg), shows)
    assert "dropped" in said(off) and "Thinking is on" not in said(off)


def test_rule_9_run_cap_trims_the_tail(tmp_path):
    cfg = ("vault:\n  images:\n    service: gemini\n    model: x\n"
           "    price: 4\n    run_cap: 10\n")
    v = build(tmp_path, config=cfg)
    job = image_jobs.plan(v, [{"for": n, "subject": "x"} for n in
                              ("Anselm", "Six", "Mill", "Maître Anselme Godinot")],
                          False, TODAY)
    assert [e.status for e in job.entries] == ["planned", "planned",
                                               "trimmed", "trimmed"]
    assert "cap for one batch" in said(job.entries[2])


# --- the extras -----------------------------------------------------------

def test_prompt_is_whole_and_holds_no_direction(tmp_path):
    _, e = one(build(tmp_path), {"for": "Anselm", "subject": "A man on a dock.",
                                 "blocks": ["Oil", "Etching"]})
    assert e.prompt == "Regency, 1814.\n\nDark oil painting.\n\nA man on a dock."
    assert "worst moment" not in e.prompt
    assert "Etching" in said(e)
    assert e.status == "planned"


def test_references_come_from_shows_in_order(tmp_path):
    v = build(tmp_path)
    (v / "NPCs" / "Second.md").write_text(
        note("npc", "portrait: _attachments/characters/second.png\n"),
        encoding="utf-8")
    (v / "_attachments" / "characters" / "second.png").write_bytes(PNG)
    _, e = one(v, {"for": "Anselm", "subject": "x", "shows": ["Second", "Marta"]})
    assert [Path(r).name for r in e.refs] == ["second.png", "marta.png"]
    assert all(Path(r).is_absolute() for r in e.refs)


def test_an_ambiguous_reference_says_so_and_its_path_works(tmp_path):
    v = build(tmp_path)
    (v / "PCs" / "_resources").mkdir()
    (v / "PCs" / "_resources" / "Marta.md").write_text(note("pc"), encoding="utf-8")
    _, e = one(v, {"for": "Anselm", "subject": "x", "shows": ["Marta", "Nobody"]})
    assert e.refs == []
    assert e.said == [
        "left out the reference picture for Marta: 2 notes match: "
        "NPCs/Marta.md, PCs/_resources/Marta.md; pass its path",
        "left out the reference picture for Nobody: no such note"]
    _, e = one(v, {"for": "Anselm", "subject": "x", "shows": ["NPCs/Marta.md"]})
    assert [Path(r).name for r in e.refs] == ["marta.png"]


def test_a_missing_or_oversized_reference_is_dropped_and_said(tmp_path, monkeypatch):
    v = build(tmp_path)
    _, e = one(v, {"for": "Anselm", "subject": "x", "shows": ["Ghost", "Big"]})
    assert e.refs == [] and "missing" in e.said[0] and "5 MB" in e.said[1]
    real = Path.read_bytes

    def flaky(self):
        if self.name == "marta.png":
            raise OSError("not downloaded")
        return real(self)
    monkeypatch.setattr(Path, "read_bytes", flaky)
    _, e = one(v, {"for": "Anselm", "subject": "x", "shows": ["Marta"]})
    assert e.refs == [] and "could not be read" in said(e)


def test_dest_for_names_with_spaces_apostrophes_and_accents(tmp_path):
    v = build(tmp_path)
    (v / "NPCs" / "O'Brien's Ghost.md").write_text(note("npc"), encoding="utf-8")
    job = image_jobs.plan(v, [{"for": "Maître Anselme Godinot", "subject": "x"},
                              {"for": "O'Brien's Ghost", "subject": "x"}],
                          False, TODAY)
    assert job.entries[0].dest == "_attachments/characters/maître-anselme-godinot"
    assert job.entries[1].dest == "_attachments/characters/o'brien's-ghost"


def test_a_stated_price_makes_any_model_priced(tmp_path):
    cfg = "vault:\n  images:\n    service: gemini\n    model: x\n    price: 3\n"
    job, e = one(build(tmp_path, config=cfg), {"for": "Anselm", "subject": "x"})
    assert job.priced and e.estimate == 3


def test_unpriced_on_plans_with_no_estimates(tmp_path):
    cfg = ("vault:\n  images:\n    service: gemini\n    model: x\n"
           "    unpriced: true\n    run_cap: 1\n")
    job = image_jobs.plan(build(tmp_path, config=cfg),
                          [{"for": "Anselm", "subject": "x"},
                           {"for": "Six", "subject": "x"}], False, TODAY)
    assert not job.priced
    assert [e.status for e in job.entries] == ["planned", "planned"]
    assert all(e.estimate is None for e in job.entries)


def test_job_round_trips_and_holds_no_key(tmp_path):
    job, _ = one(build(tmp_path), {"for": "Anselm", "subject": "x"})
    assert image_jobs.load(job.id) == job
    assert SECRET not in image_jobs.job_file(job.id).read_text(encoding="utf-8")
    assert not list(image_jobs.folder(job.id).glob("*.tmp"))


def test_old_jobs_are_pruned(tmp_path):
    root = tool_cache.cache_root() / "images"
    for name, days in (("old", 15), ("recent", 13)):
        d = root / name
        d.mkdir(parents=True)
        (d / "job.json").write_text("{}", encoding="utf-8")
        t = time.time() - days * 86400 - 3600
        for p in (d / "job.json", d):
            os.utime(p, (t, t))
    image_jobs.prune(date.today())
    assert not (root / "old").exists() and (root / "recent").exists()


def _aged_job(root, name, made_days_ago, kept_on=None):
    d = root / name
    d.mkdir(parents=True)
    body = {} if kept_on is None else {"kept_on": kept_on}
    (d / "job.json").write_text(json.dumps(body), encoding="utf-8")
    t = time.time() - made_days_ago * 86400 - 3600
    for p in (d / "job.json", d):
        os.utime(p, (t, t))


def test_a_replace_keeps_the_job_14_days_from_the_replace(tmp_path):
    root = tool_cache.cache_root() / "images"
    today = date(2026, 11, 20)
    # made long ago; replaced 13 days before today: kept. Replaced 15 days: gone.
    base = (date.today() - today).days   # move the file times to the fixed day
    _aged_job(root, "replaced-lately", 40 + base, "2026-11-07")
    _aged_job(root, "replaced-long-ago", 40 + base, "2026-11-05")
    _aged_job(root, "never-replaced", 40 + base)
    image_jobs.prune(today)
    assert (root / "replaced-lately").exists()
    assert not (root / "replaced-long-ago").exists()
    assert not (root / "never-replaced").exists()


def _temp_job(tmp_path, monkeypatch, job_id="job1", pending=None, ext_file=True,
              status="held"):
    monkeypatch.setenv("GMA_CACHE", str(tmp_path / "cache"))
    temp = tmp_path / "tmp"
    monkeypatch.setattr(image_jobs, "TEMP", lambda: str(temp))
    old = temp / "gm-apprentice-images" / job_id
    old.mkdir(parents=True)
    if ext_file:
        (old / "held-01.png").write_bytes(PNG)
    entry = {"n": 1, "note": "n.md", "kind": "npc", "prompt": "p", "refs": [],
             "shape": "3:4", "pending": pending or str(old / "held-01"),
             "dest": "d", "after": None, "replace": False, "estimate": None,
             "status": status, "ext": "png"}
    job = {"id": job_id, "vault": str(tmp_path), "service": "codex",
           "model": "m", "priced": False, "unprompted": False, "spent": 0,
           "entries": [entry]}
    (old / "job.json").write_text(json.dumps(job), encoding="utf-8")
    return old


def test_adopt_moves_a_temp_job_with_its_pictures(tmp_path, monkeypatch):
    old = _temp_job(tmp_path, monkeypatch)
    cache = tool_cache.cache_root() / "images"
    image_jobs.adopt("job1")
    assert not old.exists()
    assert (cache / "job1" / "held-01.png").read_bytes() == PNG
    assert image_jobs.load("job1").entries[0].pending == str(cache / "job1" / "held-01")
    assert not list(cache.glob(".moving-*"))


def test_adopt_leaves_the_job_when_the_cache_cannot_be_written(tmp_path, monkeypatch):
    old = _temp_job(tmp_path, monkeypatch)
    monkeypatch.setattr(image_jobs, "_writable", lambda root: False)
    image_jobs.adopt("job1")
    assert old.exists()


def test_lookups_never_move_a_temp_job(tmp_path, monkeypatch):
    old = _temp_job(tmp_path, monkeypatch)
    assert image_jobs.folder("job1") == old
    image_jobs.load("job1")
    image_jobs.waiting(tmp_path)
    assert (old / "job.json").is_file()
    assert not (tool_cache.cache_root() / "images" / "job1").exists()


def test_a_draw_locked_job_is_not_moved_by_plan_or_place(tmp_path, monkeypatch):
    old = _temp_job(tmp_path, monkeypatch)
    with image_jobs.draw_lock("job1"):
        assert (old / image_jobs.LOCK).exists()
        image_jobs.adopt("job1")
        image_jobs.adopt_all(tmp_path)
        assert old.exists()
        with pytest.raises(image_jobs.Stop):
            with image_jobs.draw_lock("job1"):
                pass
    assert not (old / image_jobs.LOCK).exists()
    image_jobs.adopt_all(tmp_path)
    assert not old.exists()


def test_a_stale_lock_does_not_block(tmp_path, monkeypatch):
    old = _temp_job(tmp_path, monkeypatch)
    lock = old / image_jobs.LOCK
    lock.write_bytes(b"")
    t = time.time() - 3 * 3600
    os.utime(lock, (t, t))
    image_jobs.adopt("job1")
    assert not old.exists()


def test_adopt_uses_the_target_when_another_process_moved_first(tmp_path, monkeypatch):
    old = _temp_job(tmp_path, monkeypatch)
    cache = tool_cache.cache_root() / "images"
    real = os.rename

    def lose_race(src, dst):
        (cache / "job1").mkdir(parents=True)
        (cache / "job1" / "job.json").write_text("{}", encoding="utf-8")
        real(src, dst)          # now fails: the target exists and is not empty
    monkeypatch.setattr(os, "rename", lose_race)
    image_jobs.adopt("job1")
    assert (cache / "job1" / "job.json").read_text(encoding="utf-8") == "{}"
    assert not old.exists() and not list(cache.glob(".moving-*"))


def test_adopt_ignores_a_bad_job_id(tmp_path, monkeypatch):
    old = _temp_job(tmp_path, monkeypatch)
    image_jobs.adopt("../x")
    image_jobs.adopt("")
    assert old.exists()
    assert not (tool_cache.cache_root() / "images" / "job1").exists()


def test_unreadable_entries_keep_the_source_and_other_jobs_move(tmp_path, monkeypatch):
    bad = _temp_job(tmp_path, monkeypatch, job_id="bad")
    data = json.loads((bad / "job.json").read_text(encoding="utf-8"))
    for broken in (None, ["x"]):
        data["entries"] = broken
        (bad / "job.json").write_text(json.dumps(data), encoding="utf-8")
        image_jobs.adopt("bad")
        assert (bad / "job.json").is_file()
        assert not (bad / image_jobs.LOCK).exists()
    good = _temp_job(tmp_path, monkeypatch, job_id="good")
    image_jobs.adopt_all(tmp_path)
    assert bad.exists() and not good.exists()
    cache = tool_cache.cache_root() / "images"
    assert (cache / "good" / "job.json").is_file()
    assert not list(cache.glob(".moving-*"))


def test_adopt_holds_the_lock_and_leaves_none_in_the_copy(tmp_path, monkeypatch):
    old = _temp_job(tmp_path, monkeypatch)
    cache = tool_cache.cache_root() / "images"
    (old / image_jobs.LOCK).write_bytes(b"")        # a fresh draw
    image_jobs.adopt("job1")
    assert old.exists() and not (cache / "job1").exists()
    (old / image_jobs.LOCK).unlink()
    seen = []
    real = shutil.copytree

    def watch(src, dst, *a, **k):
        seen.append((Path(src) / image_jobs.LOCK).exists())
        return real(src, dst, *a, **k)
    monkeypatch.setattr(shutil, "copytree", watch)
    image_jobs.adopt("job1")
    assert seen == [True]                           # held during the copy
    assert (cache / "job1" / "job.json").is_file()
    assert not (cache / "job1" / image_jobs.LOCK).exists()
    assert not old.exists()


def test_a_failed_adopt_releases_the_lock(tmp_path, monkeypatch):
    old = _temp_job(tmp_path, monkeypatch, ext_file=False)
    image_jobs.adopt("job1")
    assert not (old / image_jobs.LOCK).exists()


def test_a_differently_spelled_path_is_still_rewritten(tmp_path, monkeypatch):
    _temp_job(tmp_path, monkeypatch, pending="/private/elsewhere/spelling/job1/held-01")
    cache = tool_cache.cache_root() / "images"
    image_jobs.adopt("job1")
    assert image_jobs.load("job1").entries[0].pending == str(cache / "job1" / "held-01")


def test_a_missing_picture_file_blocks_the_move(tmp_path, monkeypatch):
    old = _temp_job(tmp_path, monkeypatch, ext_file=False)
    image_jobs.adopt("job1")
    assert (old / "job.json").is_file()
    assert not (tool_cache.cache_root() / "images" / "job1").exists()
    assert not list((tool_cache.cache_root() / "images").glob(".moving-*"))


def test_dot_folders_are_skipped_and_old_ones_pruned(tmp_path, monkeypatch):
    monkeypatch.setenv("GMA_CACHE", str(tmp_path / "cache"))
    root = tool_cache.cache_root() / "images"
    _aged_job(root, ".moving-x-1234", 5)
    _aged_job(root, ".moving-y-5678", 0)
    d = root / ".moving-x-1234"
    (d / "job.json").write_text(json.dumps({"vault": str(tmp_path)}), encoding="utf-8")
    assert image_jobs.waiting(tmp_path) == []
    image_jobs.prune(date.today())
    assert not d.exists() and (root / ".moving-y-5678").exists()


# --- rulings 2 to 5 ---------------------------------------------------------

def test_a_bad_requests_list_stops_naming_the_entry(tmp_path):
    v = build(tmp_path)
    with pytest.raises(image_jobs.Stop):
        image_jobs.plan(v, {"for": "x"}, False, TODAY)  # type: ignore[arg-type]
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.plan(v, [{"for": "Anselm", "subject": "x"}, {"for": "Six"}],
                        False, TODAY)
    assert "Request 2" in str(err.value)


def test_an_unsupported_kind_is_refused_for_that_picture_only(tmp_path):
    job = image_jobs.plan(build(tmp_path), [{"for": "Overview", "subject": "x"},
                                            {"for": "Anselm", "subject": "x"}],
                          False, TODAY)
    assert job.entries[0].status == "refused"
    assert "pictures for a campaign_overview note are not supported yet" in said(
        job.entries[0])
    assert job.entries[1].status == "planned"


def test_an_unreadable_guidance_note_stops(tmp_path, monkeypatch):
    v = build(tmp_path)
    import image_guidance

    def boom(*a):
        raise OSError("not downloaded")
    monkeypatch.setattr(image_guidance, "read", boom)
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.plan(v, [{"for": "Anselm", "subject": "x"}], False, TODAY)
    assert str(err.value) == ("The Image Guidance note at "
                              "_Campaign/Image_Guidance.md could not be read.")


def test_no_guidance_note_is_said_once_and_prompts_are_the_subject(tmp_path):
    v = build(tmp_path, guide=None)
    job = image_jobs.plan(v, [{"for": "Anselm", "subject": "A man."},
                              {"for": "Six", "subject": "A woman."}], False, TODAY)
    line = "No Image Guidance note yet; pictures are drawn with no campaign style."
    assert sum(line in e.said for e in job.entries) == 1
    assert job.entries[0].prompt == "A man."


def test_a_damaged_state_file_propagates_for_the_cli(tmp_path):
    v = build(tmp_path)
    (v / vaultlib.STATE_FILE).write_text(
        json.dumps({"images": {"months": {"2026-11": {"cents": "lots"}}}}),
        encoding="utf-8")
    with pytest.raises(vaultlib.StateUnreadable):
        image_jobs.plan(v, [{"for": "Anselm", "subject": "x"}], False, TODAY)


# --- fix round 1 -----------------------------------------------------------

def test_the_months_ceiling_counts_what_this_run_has_planned(tmp_path):
    cfg = ("vault:\n  images:\n    service: gemini\n    model: x\n"
           "    price: 60\n    run_cap: 1000\n    attempt_limit: 100\n")
    v = build(tmp_path, config=cfg)
    (v / vaultlib.STATE_FILE).write_text(
        json.dumps({"images": {"months": {"2026-11": {"cents": 1900}}}}),
        encoding="utf-8")
    job = image_jobs.plan(v, [{"for": "Anselm", "subject": "x"},
                              {"for": "Six", "subject": "x"}], False, TODAY)
    assert [e.status for e in job.entries] == ["planned", "trimmed"]
    assert "this month's ceiling (2000 cents) would be passed" in said(job.entries[1])


def test_references_outside_the_vault_are_not_used(tmp_path):
    v = build(tmp_path)
    outside = tmp_path / "outside.png"
    outside.write_bytes(PNG)
    (v / "NPCs" / "Up.md").write_text(
        note("npc", "portrait: ../outside.png\n"), encoding="utf-8")
    (v / "NPCs" / "Abs.md").write_text(
        note("npc", f"portrait: {outside}\n"), encoding="utf-8")
    (v / "_attachments" / "characters" / "link.png").symlink_to(outside)
    (v / "NPCs" / "Link.md").write_text(
        note("npc", "portrait: _attachments/characters/link.png\n"),
        encoding="utf-8")
    _, e = one(v, {"for": "Anselm", "subject": "x",
                   "shows": ["Up", "Abs", "Link"]})
    assert e.refs == []
    assert e.said == [f"{n}'s picture is outside the vault; not used as a reference"
                      for n in ("Up", "Abs", "Link")]


def test_four_character_likenesses_at_most(tmp_path):
    import image_gemini
    v = build(tmp_path)
    names = add_people(v, 6)
    _, e = one(v, {"for": "Anselm", "subject": "x", "shows": names})
    cap = image_gemini.ACCEPTS.characters
    assert len(e.refs) == cap == 4
    assert [Path(r).stem for r in e.refs] == names[:4]
    left = [ln for ln in e.said if "character likenesses" in ln]
    assert len(left) == 2 and left[0].startswith(
        "only 4 character likenesses can be sent with one picture;")
    assert "NPCs/Extra4.md was left out" in left[0]


def test_places_do_not_count_against_the_character_limit(tmp_path):
    v = build(tmp_path, config="vault:\n  images:\n    service: gemini\n"
              "    model: gemini-nano-banana-2.1\n    attempt_limit: 100\n")
    people = add_people(v, 4)
    places = add_people(v, 3, kind="location", prefix="Place")
    _, e = one(v, {"for": "Anselm", "subject": "x", "shows": people + places})
    assert len(e.refs) == 7 and e.said == []


def test_the_overall_reference_cap_is_kept(tmp_path):
    import image_gemini
    v = build(tmp_path, config="vault:\n  images:\n    service: gemini\n"
              "    model: gemini-nano-banana-2.1\n    attempt_limit: 100\n")
    places = add_people(v, image_gemini.ACCEPTS.references + 2,
                        kind="location", prefix="Place")
    _, e = one(v, {"for": "Anselm", "subject": "x", "shows": places})
    assert len(e.refs) == image_gemini.ACCEPTS.references
    assert len(e.said) == 2 and "reference pictures can be sent" in e.said[0]


def test_two_pictures_for_one_place_are_refused_the_second_time(tmp_path):
    v = build(tmp_path)
    base = {"for": "Session 03 Wrap-Up", "subject": "s", "name": "Mill",
            "after": "The party"}
    job = image_jobs.plan(v, [
        {"for": "Anselm", "subject": "x"}, {"for": "Anselm", "subject": "y"},
        base, {**base, "name": "MILL"}], False, TODAY)
    a, b, c, d = job.entries
    assert (a.status, b.status, c.status, d.status) == (
        "planned", "refused", "planned", "refused")
    assert "another picture in this plan goes to the same place" in said(b)
    assert "another picture in this plan goes to the same place" in said(d)


def test_a_refused_earlier_entry_does_not_block_a_later_one(tmp_path):
    v = build(tmp_path)
    job = image_jobs.plan(v, [{"for": "Marta", "subject": "x"},
                              {"for": "Marta", "subject": "x", "replace": True}],
                          False, TODAY)
    assert [e.status for e in job.entries] == ["refused", "planned"]


def test_the_portrait_is_read_like_ingest_reads_it(tmp_path):
    v = build(tmp_path)
    (v / "NPCs" / "Quoted.md").write_text(
        '---\ntype: npc\nportrait: "_attachments/characters/q.png"  # pic\n---\n',
        encoding="utf-8")
    _, e = one(v, {"for": "Quoted", "subject": "x"})
    assert e.status == "refused" and "already has a picture" in said(e)


def test_a_name_with_nothing_left_is_refused(tmp_path):
    v = build(tmp_path)
    _, e = one(v, {"for": "Session 03 Wrap-Up", "subject": "s", "name": "???",
                   "after": "The party"})
    assert e.status == "refused"
    assert "that name leaves nothing to call the picture file" in said(e)


@pytest.mark.parametrize("job_id", ["../x", "a/b", "..", "", "a\\b"])
def test_load_refuses_odd_ids_without_touching_disk(job_id):
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.load(job_id)
    assert "on this machine" in str(err.value)


def test_load_missing_or_damaged_jobs_stop_plainly(tmp_path):
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.load("20261109-nothing")
    assert str(err.value) == "No picture job 20261109-nothing on this machine."
    job, _ = one(build(tmp_path), {"for": "Anselm", "subject": "x"})
    for text in ("{not json", "[]", '{"id": "x"}'):
        image_jobs.job_file(job.id).write_text(text, encoding="utf-8")
        with pytest.raises(image_jobs.Stop) as err:
            image_jobs.load(job.id)
        assert str(err.value) == f"Picture job {job.id} could not be read."


def test_the_same_reference_twice_is_used_once(tmp_path):
    _, e = one(build(tmp_path), {"for": "Anselm", "subject": "x",
                                 "shows": ["Marta", "marta", "NPCs/Marta.md"]})
    assert len(e.refs) == 1 and e.said == []


def test_a_wrap_up_with_no_recap_says_so(tmp_path):
    v = build(tmp_path)
    (v / "Sessions" / "Session 03 Wrap-Up.md").write_text(
        RECAP.replace("## Narrative Recap", "## Notes"), encoding="utf-8")
    _, e = one(v, {"for": "Session 03 Wrap-Up", "subject": "s", "name": "m",
                   "after": "The party"})
    assert "this note has no Narrative Recap section" in said(e)


def test_fences_and_headings_in_the_recap_are_not_paragraphs(tmp_path):
    v = build(tmp_path)
    text = RECAP.replace("The miller then spoke.\n",
                         "```\nThe party code\n```\n\n### Later\n\n"
                         "The miller then spoke.\n")
    (v / "Sessions" / "Session 03 Wrap-Up.md").write_text(text, encoding="utf-8")
    base = {"for": "Session 03 Wrap-Up", "subject": "s", "name": "m"}
    job = image_jobs.plan(v, [{**base, "after": "The party"},
                              {**base, "name": "n", "after": "Later"},
                              {**base, "name": "o", "after": "The party code"}],
                          False, TODAY)
    assert job.entries[0].status == "planned"
    assert job.entries[1].status == job.entries[2].status == "refused"


# --- minor wave: J1, J2 ---------------------------------------------------

def test_a_trimmed_picture_does_not_block_a_later_one_for_its_place(tmp_path):
    cfg = ("vault:\n  images:\n    service: gemini\n    model: x\n"
           "    price: 4\n    run_cap: 5\n")
    v = build(tmp_path, config=cfg)
    job = image_jobs.plan(v, [
        {"for": "Six", "subject": "x"},
        {"for": "Anselm", "subject": "x"},
        {"for": "Anselm", "subject": "y"}], False, TODAY)
    a, b, c = job.entries
    assert (a.status, b.status, c.status) == ("planned", "trimmed", "trimmed")
    assert "cap for one batch" in said(c)
    assert "same place" not in said(c)


def test_a_copy_of_a_surviving_picture_is_still_refused(tmp_path):
    v = build(tmp_path)
    job = image_jobs.plan(v, [{"for": "Anselm", "subject": "x"},
                              {"for": "Anselm", "subject": "y"}], False, TODAY)
    assert [e.status for e in job.entries] == ["planned", "refused"]
    assert job.entries[1].estimate is None


def test_an_unusable_reference_listed_twice_is_said_once(tmp_path):
    v = build(tmp_path)
    _, e = one(v, {"for": "Anselm", "subject": "x",
                   "shows": ["Ghost", "Ghost", "Nobody", "Nobody"]})
    assert len(e.said) == 2


# --- minor wave 2: C3 -------------------------------------------------------

def test_counted_is_singular_for_one():
    assert image_jobs.counted(1) == "1 picture"
    assert image_jobs.counted(0) == "0 pictures"
    assert image_jobs.counted(2, "reference picture") == "2 reference pictures"
    assert image_jobs.counted(1, "character likeness", "character likenesses") \
        == "1 character likeness"


def test_one_dropped_reference_is_not_pictures(tmp_path):
    base = ("vault:\n  images:\n    service: gemini\n"
            "    model: gemini-nano-banana-2.1\n    thinking: true\n"
            "    attempt_limit: 6.1\n")
    shows = {"for": "Anselm", "subject": "x", "shows": ["Marta"]}
    _, on = one(build(tmp_path, config=base), shows)
    assert "dropped 1 reference picture to stay" in said(on)


def test_a_refused_duplicate_says_only_that_it_is_a_duplicate(tmp_path):
    base = ("vault:\n  images:\n    service: gemini\n"
            "    model: gemini-nano-banana-2.1\n    thinking: true\n"
            "    attempt_limit: 6.1\n")
    v = build(tmp_path, config=base)
    req = {"for": "Anselm", "subject": "x", "shows": ["Marta"]}
    job = image_jobs.plan(v, [req, req], False, TODAY)
    a, b = job.entries
    assert (a.status, b.status) == ("planned", "refused")
    assert "dropped 1 reference picture" in said(a)
    assert b.said == ["another picture in this plan goes to the same place"]


def test_a_job_file_from_before_usage_was_kept_still_loads(tmp_path):
    v = build(tmp_path)
    job = image_jobs.plan(v, [{"for": "Anselm", "subject": "x"}], False, TODAY)
    path = image_jobs.job_file(job.id)
    data = json.loads(path.read_text(encoding="utf-8"))
    for entry in data["entries"]:
        del entry["usage"]
    path.write_text(json.dumps(data), encoding="utf-8")
    assert image_jobs.load(job.id).entries[0].usage is None


def test_a_picture_refused_for_cost_with_thinking_on_names_thinking(tmp_path):
    base = ("vault:\n  images:\n    service: gemini\n"
            "    model: gemini-nano-banana-2.1\n    attempt_limit: 5\n")
    _, on = one(build(tmp_path / "a", config=base + "    thinking: true\n"),
                {"for": "Anselm", "subject": "x"})
    assert on.status == "refused"
    assert said(on) == ("over the limit for one attempt. Thinking is on, which "
                        "costs more: raise the limit for one attempt or turn "
                        "thinking off.")
    _, off = one(build(tmp_path / "b", config=base.replace("5", "3")
                                   + "    thinking: false\n"),
                 {"for": "Anselm", "subject": "x"})
    assert off.status == "refused" and said(off) == "over the limit for one attempt"


def test_default_settings_plan_four_likenesses_with_thinking_off_or_on(tmp_path):
    for n, extra in enumerate(("", "    thinking: false\n")):
        v = build(tmp_path / str(n), config="vault:\n  images:\n    service: gemini\n"
                  "    model: gemini-nano-banana-2.1\n" + extra)
        people = add_people(v, 4)
        _, e = one(v, {"for": "Anselm", "subject": "x" * 2000, "shows": people})
        assert e.status == "planned" and len(e.refs) == 4, extra
        assert e.estimate is not None and e.estimate < 10


# --- final wave: A2, A8 -----------------------------------------------------

@pytest.mark.parametrize("where, value", [
    ("spent", "abc"), ("spent", None), ("spent", True),
    ("n", "1"), ("attempts", None), ("attempts", 1.5), ("attempts", False),
    ("status", 5), ("estimate", "4"), ("cost", []), ("refs", "a.png"),
    ("refs", [1]), ("pending", 3), ("dest", None)])
def test_a_hand_damaged_job_file_is_one_plain_stop(tmp_path, where, value):
    job, _ = one(build(tmp_path), {"for": "Anselm", "subject": "x"})
    path = image_jobs.job_file(job.id)
    data = json.loads(path.read_text(encoding="utf-8"))
    if where == "spent":
        data["spent"] = value
    else:
        data["entries"][0][where] = value
    path.write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.load(job.id)
    assert str(err.value) == f"Picture job {job.id} could not be read."


def test_a_stated_price_is_not_the_estimate_for_a_model_with_rates(tmp_path):
    cfg = ("vault:\n  images:\n    service: gemini\n"
           "    model: gemini-nano-banana-2.1\n    price: 1\n")
    _, e = one(build(tmp_path, config=cfg), {"for": "Anselm", "subject": "x"})
    assert e.estimate is not None and e.estimate > 3


def test_the_one_price_rule(monkeypatch):
    known = "gemini-nano-banana-2.1"
    assert image_jobs.stated_price(known, 1) is None
    assert image_jobs.stated_price("x", 1) == 1
    assert image_jobs.stated_price("x", None) is None
    assert image_jobs.estimate(known, 1, 0, 0, False) > 3
    assert image_jobs.estimate("x", 1, 3, 99, True) == 1
    assert image_jobs.estimate("x", None, 0, 0, False) is None
    assert image_jobs.is_priced(known, None) and image_jobs.is_priced("x", 2)
    assert not image_jobs.is_priced("x", None)


# --- final wave: B4, B5 -------------------------------------------------------

@pytest.mark.parametrize("name", ["Anselm.png", "ANSELM.JPG", "anselm.webp"])
def test_an_existing_picture_is_found_whatever_its_letter_case(tmp_path, name):
    v = build(tmp_path)
    (v / "_attachments" / "characters" / name).write_bytes(PNG)
    _, e = one(v, {"for": "Anselm", "subject": "x"})
    assert e.status == "refused" and said(e) == "it already has a picture"


def test_plan_and_place_share_one_reading_of_existing_pictures():
    import image_place
    assert image_place._existing is image_jobs.existing_pictures


@pytest.mark.parametrize("field", [
    "portrait: [_attachments/characters/a.png, b.png]\n",
    "portrait:\n  - _attachments/characters/a.png\n",
    "portrait: |\n  _attachments/characters/a.png\n"])
@pytest.mark.parametrize("replace", [False, True])
def test_a_portrait_that_is_not_a_single_path_is_refused_as_place_refuses_it(
        tmp_path, field, replace):
    v = build(tmp_path)
    (v / "NPCs" / "Odd.md").write_text(note("npc", field), encoding="utf-8")
    _, e = one(v, {"for": "Odd", "subject": "x", "replace": replace})
    assert e.status == "refused"
    assert said(e) in (
        "NPCs/Odd.md already has a picture (its portrait is not a single path)",
        "NPCs/Odd.md has frontmatter that could not be read")
    # and place, given the same note, says the same
    import image_place
    import vault_write
    lines = []
    e.status, e.dest, e.ext, e.pending = "drawn", "_attachments/characters/odd", "png", str(tmp_path / "p")
    (tmp_path / "p.png").write_bytes(PNG)
    assert image_place._prepare(v, vault_write.Batch(v), e, lines) is None
    assert lines == [f"{said(e)}; picture 1 was not placed"]


# --- the fill's list: notes that could have a picture and have none ------

BUILT_MISSING = [("location", "Locations/Mill.md"),
                 ("npc", "NPCs/Anselm.md"),
                 ("npc", "NPCs/Maître Anselme Godinot.md")]


def test_missing_lists_blank_portraits_of_drawable_kinds(tmp_path):
    # Marta has a picture; Ghost's portrait names a missing file (replacing
    # a set portrait needs the GM to name it; a broken link is campaign-qa's);
    # Bad and Big name files that are there; Six is a PC.
    assert image_jobs.missing(build(tmp_path), pcs=False) == BUILT_MISSING


def test_missing_includes_pcs_only_when_asked(tmp_path):
    v = build(tmp_path)
    assert ("pc", "PCs/Six.md") in image_jobs.missing(v, pcs=True)
    assert all(t != "pc" for t, _ in image_jobs.missing(v, pcs=False))


def test_missing_honours_the_kinds_setting(tmp_path):
    v = build(tmp_path, config="vault:\n  images:\n    kinds: [location]\n")
    assert image_jobs.missing(v, pcs=False) == [("location", "Locations/Mill.md")]


def test_missing_skips_templates_scenes_odd_portraits_and_untyped(tmp_path):
    v = build(tmp_path)
    extra = {
        "_Templates/_Template_NPC.md": note("npc"),
        "Scenes/The Mill.md": note("scene"),
        "NPCs/Listed.md": note("npc", "portrait:\n  - a.png\n"),
        "NPCs/Untyped.md": "---\nname: x\n---\n# Body\n",
        "NPCs/Nofront.md": "# Body\n",
    }
    for rel, text in extra.items():
        p = v / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    assert image_jobs.missing(v, pcs=False) == BUILT_MISSING


def test_missing_leaves_out_a_note_whose_picture_file_is_there(tmp_path):
    v = build(tmp_path)
    (v / "_attachments" / "characters" / "anselm.png").write_bytes(PNG)
    assert ("npc", "NPCs/Anselm.md") not in image_jobs.missing(v, pcs=False)
    req = {"for": "Anselm", "subject": "x"}
    assert one(v, req)[1].status == "refused"     # plan agrees


UNASKED = ("vault:\n  images:\n    source: codex\n    auto: true\n")


def test_more_than_ten_unasked_are_never_planned(tmp_path, monkeypatch):
    monkeypatch.setattr(image_codex, "login",
                        lambda: image_codex.Login("chatgpt", "Logged in using ChatGPT"))
    v = build(tmp_path, config=UNASKED)
    reqs = [{"for": "Anselm", "subject": f"x{i}"} for i in range(11)]
    before = set(image_jobs.roots()[0].glob("*")) if image_jobs.roots()[0].exists() else set()
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.plan(v, reqs, True, TODAY)
    assert "11 pictures were asked for without the GM" in str(err.value)
    assert "fill" in str(err.value)
    after = set(image_jobs.roots()[0].glob("*")) if image_jobs.roots()[0].exists() else set()
    assert after == before                        # no job saved
    assert image_jobs.plan(v, reqs[:10], True, TODAY).entries


def test_unasked_waits_for_the_image_guidance_note(tmp_path, monkeypatch):
    monkeypatch.setattr(image_codex, "login",
                        lambda: image_codex.Login("chatgpt", "Logged in using ChatGPT"))
    v = build(tmp_path, config=UNASKED, guide=None)
    with pytest.raises(image_jobs.Stop) as err:
        image_jobs.plan(v, [{"for": "Anselm", "subject": "x"}], True, TODAY)
    assert "No Image Guidance note yet" in str(err.value)
    # asked for, it still draws, with no campaign style
    assert image_jobs.plan(v, [{"for": "Anselm", "subject": "x"}], False, TODAY).entries


def test_a_job_records_the_vault_resolved(tmp_path, monkeypatch):
    v = build(tmp_path)
    monkeypatch.chdir(v.parent)
    job = image_jobs.plan(Path("vault"), [{"for": "Anselm", "subject": "x"}], False, TODAY)
    assert job.vault == str(v.resolve())


def test_the_draw_lock_refuses_a_bad_job_id():
    for bad in ("../x", "", ".."):
        with pytest.raises(image_jobs.Stop):
            with image_jobs.draw_lock(bad):
                pass
