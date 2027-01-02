"""scripts/check_fitd_data.py against tiny hand-made stand-ins for the two
private sources (no real book or Foundry text is in the repo)."""
import copy
import json
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent
SCRIPT = REPO / "scripts" / "check_fitd_data.py"

ABILITY = "When you tinker with a gizmo of invented design, take +1 effect and one spare bolt."
CLAIMS = [[{"name": f"Claim {r}{c}", "benefit": f"benefit {r}{c}"} for c in range(5)] for r in range(3)]
CLAIMS[1][2] = {"name": "Lair", "benefit": ""}
CLAIMS[0][0] = {"name": "Turf", "benefit": ""}

DATA = {
    "playbooks": {"cutter": {"name": "Cutter", "abilities": [
        {"name": "Tinkerer", "text": ABILITY, "circles": 1},
        {"name": "Veteran", "text": "Choose another.", "circles": 3}]}},
    "crews": {"cult": {"name": "Cult",
        "abilities": [{"name": "Chanting", "text": "Your chants carry further.", "circles": 2}],
        "upgrades": [{"name": "Cult rigging", "note": "load", "boxes": 1},
                     {"name": "Ordained", "note": "+1 trauma box", "boxes": 3}],
        "lair": [{"id": "vault", "name": "Vault", "boxes": 2}, {"id": "hidden", "name": "Hidden", "boxes": 1}],
        "claims": CLAIMS}},
    "common": {"mastery": {"boxes": 4}},
}


def foundry_rows():
    claims = [c for row in CLAIMS for c in row]
    turfs = {str(i + 1): {"name": {"Turf": "BITD.Turf", "Lair": "BITD.Lair"}.get(c["name"], c["name"]),
                          "description": c["benefit"]} for i, c in enumerate(claims)}
    sysd = lambda cls, desc, price: {"class": cls, "description": desc, "price": price}  # noqa: E731
    return {
        "abilities.db": [{"name": "(C) Tinkerer", "system": sysd("Cutter", "When you  tinker with a gizmo of invented design, take +1 effect and one spare bolt.", 1)},
                         {"name": "(C) Veteran", "system": sysd("Cutter", "Choose another.", 3)}],
        "crew_abilities.db": [{"name": "(C) Chanting", "system": sysd("Cult", "Your chants carry further.", 2)}],
        "crew_upgrades.db": [{"name": "(C) Cult Rigging", "system": sysd("Cult", "x", 1)},
                             {"name": "(C) Ordained", "system": sysd("", "x", 3)},
                             {"name": "Vault 1", "system": sysd("", "x", 1)}, {"name": "Vault 2", "system": sysd("", "x", 1)},
                             {"name": "Hidden Lair", "system": sysd("", "x", 1)},
                             {"name": "Mastery", "system": sysd("", "x", 4)}],
        "crew_types.db": [{"name": "Cult", "system": {"turfs": turfs}}],
    }


def book_json(text=ABILITY):
    return {"sections": [{"content": "Filler.\n" + text.replace(" ", "\n", 3) + "\nMore filler."}]}


def run(tmp_path, data=DATA, rows=None, book=None, with_book=True, with_foundry=True):
    d = tmp_path / "data"
    d.mkdir(exist_ok=True)
    for k, v in data.items():
        (d / f"{k}.json").write_text(json.dumps(v))
    packs = tmp_path / "packs"
    if with_foundry:
        packs.mkdir(exist_ok=True)
        for name, items in (rows or foundry_rows()).items():
            (packs / name).write_text("\n".join(json.dumps(i) for i in items) + "\n")
    bk = tmp_path / "book.json"
    if with_book:
        bk.write_text(json.dumps(book or book_json()))
    return subprocess.run([sys.executable, str(SCRIPT), "--data", str(d), "--book", str(bk), "--foundry", str(packs)],
                          capture_output=True, text=True)


def doctored(fn):
    d = copy.deepcopy(DATA)
    fn(d)
    return d


def test_clean_copy_passes(tmp_path):
    r = run(tmp_path)
    assert r.returncode == 0, r.stdout
    assert "0 mismatch" in r.stdout


def test_absent_sources_are_skipped(tmp_path):
    r = run(tmp_path, with_book=False, with_foundry=False)
    assert r.returncode == 0
    assert "skipped the book text" in r.stdout and "skipped the Foundry packs" in r.stdout


@pytest.mark.parametrize("name,fn,needle", [
    ("ability text", lambda d: d["playbooks"]["cutter"]["abilities"][0].update(text=ABILITY + " Extra word."), "Tinkerer"),
    ("circle count", lambda d: d["playbooks"]["cutter"]["abilities"][1].update(circles=2), "Veteran"),
    ("ability name", lambda d: d["playbooks"]["cutter"]["abilities"][0].update(name="Tinker"), "Tinker"),
    ("crew ability text", lambda d: d["crews"]["cult"]["abilities"][0].update(text="Changed."), "Chanting"),
    ("upgrade boxes", lambda d: d["crews"]["cult"]["upgrades"][1].update(boxes=2), "Ordained"),
    ("lair boxes", lambda d: d["crews"]["cult"]["lair"][0].update(boxes=1), "Vault"),
    ("claim name", lambda d: d["crews"]["cult"]["claims"][0][1].update(name="Other"), "Other"),
    ("claim benefit", lambda d: d["crews"]["cult"]["claims"][2][4].update(benefit="different"), "Claim 24"),
    ("mastery boxes", lambda d: d["common"]["mastery"].update(boxes=3), "Mastery"),
    ("lair list emptied", lambda d: d["crews"]["cult"].update(lair=[]), "vault"),
    ("playbook removed", lambda d: d["playbooks"].clear(), "cutter"),
    ("crew type removed", lambda d: d["crews"].clear(), "cult"),
])
def test_doctored_copy_fails(tmp_path, name, fn, needle):
    r = run(tmp_path, data=doctored(fn))
    assert r.returncode == 1, r.stdout
    assert "MISMATCH" in r.stdout and needle in r.stdout


def test_a_missing_mastery_entry_in_the_source_fails(tmp_path):
    rows = foundry_rows()
    rows["crew_upgrades.db"] = [r for r in rows["crew_upgrades.db"] if r["name"] != "Mastery"]
    r = run(tmp_path, rows=rows)
    assert r.returncode == 1 and "Mastery" in r.stdout, r.stdout


def test_a_known_source_typo_passes_only_beside_its_correction(tmp_path):
    claims = copy.deepcopy(CLAIMS)
    d = doctored(lambda d: d["crews"].update(hawkers=dict(d["crews"]["cult"], name="Hawkers", claims=claims)))
    claims[0][1] = {"name": "Lookouts", "benefit": "+1d to Survey or Hunt on your turf"}
    rows = foundry_rows()
    hawkers_turfs = copy.deepcopy(rows["crew_types.db"][0]["system"]["turfs"])
    hawkers_turfs["2"] = {"name": "Lookouts", "description": "+1d to Survey or Hunt on your turn"}
    rows["crew_types.db"].append({"name": "Hawkers", "system": {"turfs": hawkers_turfs}})
    rows["crew_abilities.db"].append({"name": "(H) Chanting", "system": {"class": "", "description": "Your chants carry further.", "price": 2}})
    rows["crew_upgrades.db"] += [{"name": "(H) Cult Rigging", "system": {"class": "", "description": "x", "price": 1}},
                                 {"name": "(H) Ordained", "system": {"class": "", "description": "x", "price": 3}}]
    r = run(tmp_path, data=d, rows=rows)
    assert r.returncode == 0, r.stdout
    claims[0][1]["benefit"] = "This benefit is completely wrong."
    r = run(tmp_path, data=d, rows=rows)
    assert r.returncode == 1 and "Lookouts" in r.stdout, r.stdout


def test_book_text_mismatch_fails(tmp_path):
    r = run(tmp_path, book=book_json("Nothing here resembles the sheet text at all, not even by accident of wording."))
    assert r.returncode == 1
    assert "book" in r.stdout and "Tinkerer" in r.stdout


def test_name_style_and_spacing_are_tolerated(tmp_path):
    d = doctored(lambda d: d["crews"]["cult"]["upgrades"][0].update(name="Cult's  rigging"))
    assert run(tmp_path, data=d).returncode == 0


def test_shipped_data_clean_where_sources_exist():
    r = subprocess.run([sys.executable, str(SCRIPT)], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout
