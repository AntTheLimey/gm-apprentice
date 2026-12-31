#!/usr/bin/env python3
"""fitd_check.py against copies of the Blades fixture vault, one figure
changed in each. The clean vault gives zero findings."""

import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "skills" / "shared" / "scripts" / "fitd_check.py"
FIXTURE = ROOT / "tools" / "publish" / "test" / "fixtures" / "fitd-vault"
NYRA = "Characters/PCs/Nyra Vale.md"
MARTA = "Characters/PCs/Marta Greaves.md"
CREW = "Characters/Crew/The Silk Lanterns.md"


def run(vault, *extra):
    r = subprocess.run([sys.executable, str(SCRIPT), str(vault), *extra],
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout


def findings(out):
    return [ln.split("\t") for ln in out.splitlines() if ln.split("\t")[0] in ("ERROR", "WARNING", "INFO")]


def changed(tmp_path, rel, old, new):
    vault = tmp_path / f"v{len(list(tmp_path.iterdir()))}"
    shutil.copytree(FIXTURE, vault)
    p = vault / rel
    text = p.read_text(encoding="utf-8")
    assert old in text, old
    p.write_text(text.replace(old, new, 1), encoding="utf-8")
    return vault


def hit(tmp_path, rel, old, new, level, locus, word):
    got = findings(run(changed(tmp_path, rel, old, new)))
    assert any(f[0] == level and f[1] == locus and word in f[2] for f in got), got


def test_clean_fixture_gives_zero_findings():
    out = run(FIXTURE)
    assert findings(out) == []
    assert "# count: 0" in out


def test_rating_over_four_is_an_error(tmp_path):
    hit(tmp_path, NYRA, "| Prowl | 3 |", "| Prowl | 5 |", "ERROR", "ratings/prowl", "tops out at 4")


def test_fourth_dot_without_mastery_warns(tmp_path):
    hit(tmp_path, NYRA, "| Prowl | 3 |", "| Prowl | 4 |", "WARNING", "ratings/prowl", "Mastery")


def test_fourth_dot_with_full_mastery_is_quiet(tmp_path):
    vault = changed(tmp_path, NYRA, "| Prowl | 3 |", "| Prowl | 4 |")
    crew = vault / CREW
    crew.write_text(crew.read_text(encoding="utf-8").replace("- Training: Prowess", "- Training: Prowess\n- Mastery (4 of 4)"), encoding="utf-8")
    assert findings(run(vault)) == []


@pytest.mark.parametrize("crew_line", ["[[The Silk Lanterns|the Lanterns]]", "[[Characters/Crew/The Silk Lanterns]]",
                                       "[[the Lanterns]]", "[[The Silk Lanterns#Claims]]", "[[Someone Else's Crew]]"])
def test_the_crew_line_finds_the_crew_as_the_sheet_does(tmp_path, crew_line):
    vault = changed(tmp_path, NYRA, "| Prowl | 3 |", "| Prowl | 4 |")
    p = vault / NYRA
    p.write_text(p.read_text(encoding="utf-8").replace("**Crew:** [[The Silk Lanterns]]", f"**Crew:** {crew_line}"), encoding="utf-8")
    crew = vault / CREW
    crew.write_text(crew.read_text(encoding="utf-8").replace("- Training: Prowess", "- Training: Prowess\n- Mastery (4 of 4)"), encoding="utf-8")
    assert findings(run(vault)) == []


def test_an_ability_line_with_its_colon_outside_the_bold_is_read(tmp_path):
    assert findings(run(changed(tmp_path, MARTA, "**Veteran:** Choose", "**Veteran**: Choose"))) == []
    got = findings(run(changed(tmp_path, MARTA, "**Battleborn:** You", "**Made Up**: You")))
    assert any(f[0] == "WARNING" and f[1] == "abilities/Made Up" and "not on the Cutter list" in f[2] for f in got), got


def test_creation_dots_info(tmp_path):
    vault = changed(tmp_path, NYRA, 'createdSession: ""', 'createdSession: "Session 1"')
    p = vault / NYRA
    p.write_text(p.read_text(encoding="utf-8").replace('asOfSession: ""', 'asOfSession: "Session 1"'), encoding="utf-8")
    assert findings(run(vault)) == []              # 8 dots, Prowl 3 by Everyone Steals
    p.write_text(p.read_text(encoding="utf-8").replace("| Study | 1 |", "| Study | 3 |"), encoding="utf-8")
    got = findings(run(vault))
    assert any(f[0] == "INFO" and f[1] == "ratings/creation" for f in got), got
    assert any(f[0] == "INFO" and f[1] == "ratings/study" for f in got), got


def test_stress_over_track_warns(tmp_path):
    hit(tmp_path, NYRA, "| Stress | 4 / 9 |", "| Stress | 10 / 9 |", "WARNING", "stress", "over the track")


def test_stress_ten_with_steady_full_is_quiet(tmp_path):
    vault = changed(tmp_path, NYRA, "| Stress | 4 / 9 |", "| Stress | 10 / 10 |")
    crew = vault / CREW
    crew.write_text(crew.read_text(encoding="utf-8").replace("- Training: Prowess", "- Training: Prowess\n- Steady"), encoding="utf-8")
    assert findings(run(vault)) == []


def test_trauma_at_max_warns_retire(tmp_path):
    hit(tmp_path, NYRA, "| Trauma | Paranoid |", "| Trauma | Cold, Haunted, Paranoid, Vicious |", "WARNING", "trauma", "retires")


def test_trauma_over_max_warns(tmp_path):
    hit(tmp_path, NYRA, "| Trauma | Paranoid |", "| Trauma | Cold, Haunted, Paranoid, Vicious, Soft |", "WARNING", "trauma", "over the track")


def test_load_over_level_warns(tmp_path):
    old = "**Load:** chosen at the start of each score."
    new = "**Load:** Light (3)\n\n| Item | Load |\n|------|------|\n| A Blade or Two | 1 |\n| Armor | 2 |\n| A Pistol | 1 |"
    hit(tmp_path, NYRA, old, new, "WARNING", "load", "over Light")


def test_stash_over_forty_warns(tmp_path):
    hit(tmp_path, NYRA, "| Stash | 6 / 40 |", "| Stash | 41 / 40 |", "WARNING", "stash", "over the tracker")


def test_coin_over_four_is_info(tmp_path):
    hit(tmp_path, NYRA, "| Coin | 2 |", "| Coin | 5 |", "INFO", "coin", "more than 4")


def test_crew_coin_over_cap_warns(tmp_path):
    hit(tmp_path, CREW, "| Coin | 3 |", "| Coin | 5 |", "WARNING", "coin", "over the lair's 4")


def test_crew_coin_with_vault_cap_is_quiet(tmp_path):
    vault = changed(tmp_path, CREW, "| Coin | 3 |", "| Coin | 8 |")
    p = vault / CREW
    p.write_text(p.read_text(encoding="utf-8").replace("- Lair: Hidden", "- Lair: Vault (1 of 2)"), encoding="utf-8")
    assert findings(run(vault)) == []


def test_rep_over_twelve_less_turf_warns(tmp_path):
    hit(tmp_path, CREW, "| Rep | 5 / 12 |", "| Rep | 12 / 12 |", "WARNING", "rep", "12 less 1 turf")


def test_wanted_and_heat_limits(tmp_path):
    hit(tmp_path, CREW, "| Wanted Level | 0 |", "| Wanted Level | 5 |", "ERROR", "wanted", "over 4")
    hit(tmp_path, CREW, "| Heat | 3 |", "| Heat | 10 |", "ERROR", "heat", "over the track")


def test_unknown_ability_warns(tmp_path):
    hit(tmp_path, NYRA, "**Ambush:**", "**Mighty Thews:**", "WARNING", "abilities/Mighty Thews", "not on the Lurk list")


def test_veteran_pick_must_exist_in_source(tmp_path):
    vault = changed(tmp_path, "Characters/PCs/Marta Greaves.md", "(Veteran, Lurk)", "(Veteran, Spider)")
    got = findings(run(vault))
    assert any(f[1] == "abilities/Ambush" and "no ability called" in f[2] for f in got), got


def test_veteran_picks_over_circles_warn(tmp_path):
    vault = changed(tmp_path, "Characters/PCs/Marta Greaves.md", "**Veteran:** Choose a special ability from another source.\n", "")
    got = findings(run(vault))
    assert any(f[1] == "abilities/Veteran" and "Veteran circle" in f[2] for f in got), got


def test_crew_ability_not_on_type_warns(tmp_path):
    hit(tmp_path, CREW, "**Everyone Steals:**", "**Deadly:**", "WARNING", "abilities/Deadly", "not on the Shadows list")


def test_claim_not_on_map_warns(tmp_path):
    hit(tmp_path, CREW, "| Lookouts |", "| Moat |", "WARNING", "claims/Moat", "not a square")
    hit(tmp_path, CREW, "| Turf 2 |", "| Turf 9 |", "WARNING", "claims/Turf 9", "no Turf 9")


def test_single_note_and_non_blades(tmp_path):
    assert "[ratings]" in run(FIXTURE / NYRA, "ratings")
    (tmp_path / "x.md").write_text("---\ntype: npc\n---\n", encoding="utf-8")
    assert "nothing checked" in run(tmp_path)


def test_crew_dot_abilities_carry_their_cap_in_the_data():
    import json
    crews = json.loads((FIXTURE.parents[2] / "lib/templates/fitd/data/crews.json").read_text(encoding="utf-8"))
    caps = {a["name"]: a["effects"] for c in crews.values() for a in c["abilities"] if "effects" in a}
    capped = sorted(n for n, fx in caps.items() if fx.get("creationDotCap") == 3)
    # every crew type but one has an ability that lets a scoundrel start an action at 3
    assert len(capped) == 6, capped
    for name in capped:
        assert caps[name]["dotActions"], name


def test_the_creation_cap_message_names_every_ability_the_data_has(tmp_path):
    import json
    crews = json.loads((FIXTURE.parents[2] / "lib/templates/fitd/data/crews.json").read_text(encoding="utf-8"))
    capped = [a["name"] for c in crews.values() for a in c["abilities"] if a.get("effects", {}).get("creationDotCap") == 3]
    vault = changed(tmp_path, NYRA, 'createdSession: ""', 'createdSession: "Session 1"')
    p = vault / NYRA
    p.write_text(p.read_text(encoding="utf-8").replace('asOfSession: ""', 'asOfSession: "Session 1"').replace("| Study | 1 |", "| Study | 3 |"), encoding="utf-8")
    (info,) = [f for f in findings(run(vault)) if f[1] == "ratings/study"]
    for name in capped:
        assert name in info[2], (name, info)


def test_survivor_raises_the_stress_max(tmp_path):
    vault = changed(tmp_path, NYRA, "| Stress | 4 / 9 |", "| Stress | 10 / 10 |")
    assert any(f[1] == "stress" for f in findings(run(vault)))            # nine boxes: ten is over
    p = vault / NYRA
    p.write_text(p.read_text(encoding="utf-8").replace(
        "**Ambush:**", "**Veteran:** x\n\n**Survivor** (Veteran, Hound): x\n\n**Ambush:**", 1), encoding="utf-8")
    assert not any(f[1] == "stress" for f in findings(run(vault)))        # Survivor: a tenth box


def test_mule_raises_the_load_limits(tmp_path):
    old = "**Load:** chosen at the start of each score."
    new = "**Load:** Heavy (6)\n\n| Item | Load |\n|------|------|\n| A | 4 |\n| B | 3 |"
    vault = changed(tmp_path, MARTA, old, new)
    assert any(f[1] == "load" and "over Heavy's 6" in f[2] for f in findings(run(vault)))
    p = vault / MARTA
    p.write_text(p.read_text(encoding="utf-8").replace("**Battleborn:**", "**Mule:** x\n\n**Battleborn:**", 1), encoding="utf-8")
    assert not any(f[1] == "load" for f in findings(run(vault)))          # Mule's Heavy is 8
    p.write_text(p.read_text(encoding="utf-8").replace("| B | 3 |", "| B | 5 |"), encoding="utf-8")
    assert any(f[1] == "load" and "over Heavy's 8" in f[2] for f in findings(run(vault)))


def test_a_claim_square_named_twice_warns(tmp_path):
    hit(tmp_path, CREW, "| Lookouts | the old bell tower over Lantern Row |",
        "| Lookouts | the old bell tower over Lantern Row |\n| Lookouts | again |",
        "WARNING", "claims/Lookouts", "same square")
