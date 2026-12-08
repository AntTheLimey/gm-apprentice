import os

import pytest

from mobrpg.commands import pull_canon
from mobrpg.commands import sync_cmd
from mobrpg import client
from mobrpg import lww
from mobrpg import node

BASE = {"world_id": "w1", "external_ref": "canticle:Characters/NPCs/Imogen_Bellamy",
        "element_id": None, "element_kind": "Person", "review_state": "pending",
        "last_synced": "", "review_note": "",
        "determined": {"profession": "Priest", "race": "Human", "sex": "Female"},
        "relationships": [{"predicate": "friend_of", "target": "Nathaniel_Rooke",
                           "event_type": "Generic", "event_id": None,
                           "review_state": "pending"}],
        "languages": []}


def test_accept_unchanged_fills_ids():
    live = {"state": "accepted", "element_id": "el-1",
            "determined": {"profession": "Priest", "race": "Human", "sex": "Female"},
            "event_ids": {"friend_of|Nathaniel_Rooke": "ev-1"}}
    out = pull_canon.apply_state(BASE, live)
    assert out["review_state"] == "accepted" and out["element_id"] == "el-1"
    assert out["relationships"][0]["event_id"] == "ev-1"
    assert out["relationships"][0]["review_state"] == "accepted"


def test_accept_after_edit_overwrites_determined():
    live = {"state": "accepted", "element_id": "el-1",
            "determined": {"profession": "Cultist", "race": "Human", "sex": "Female"},
            "event_ids": {}}
    out = pull_canon.apply_state(BASE, live)
    assert out["review_state"] == "edited"
    assert out["determined"]["profession"] == "Cultist"


def test_dismissed_records_note_and_preserves():
    live = {"state": "dismissed", "element_id": None, "review_note": "dup",
            "determined": {}, "event_ids": {}}
    out = pull_canon.apply_state(BASE, live)
    assert out["review_state"] == "dismissed" and out["review_note"] == "dup"
    assert out["determined"] == BASE["determined"]      # vault preserved


def test_deleted_flags_and_clears_id():
    prior = dict(BASE, element_id="el-1", review_state="accepted")
    live = {"state": "deleted", "element_id": "el-1", "determined": {}, "event_ids": {}}
    out = pull_canon.apply_state(prior, live)
    assert out["review_state"] == "deleted" and out["element_id"] is None


def test_pending_left_untouched():
    live = {"state": "pending", "element_id": None, "determined": {}, "event_ids": {}}
    assert pull_canon.apply_state(BASE, live) == BASE


def test_accept_stamps_last_synced():
    live = {"state": "accepted", "element_id": "el-1",
            "determined": {"profession": "Priest", "race": "Human", "sex": "Female"},
            "event_ids": {"friend_of|Nathaniel_Rooke": "ev-1"}}
    out = pull_canon.apply_state(BASE, live)
    assert out["review_state"] == "accepted"
    assert out["last_synced"] != ""


def test_dismissed_stamps_last_synced():
    live = {"state": "dismissed", "element_id": None, "review_note": "dup",
            "determined": {}, "event_ids": {}}
    out = pull_canon.apply_state(BASE, live)
    assert out["review_state"] == "dismissed"
    assert out["last_synced"] != ""


def test_already_accepted_unchanged_does_not_restamp():
    prior = dict(BASE, review_state="accepted", element_id="el-1",
                 last_synced="2020-01-01T00:00:00Z")
    live = {"state": "accepted", "element_id": "el-1",
            "determined": dict(prior["determined"]), "event_ids": {}}
    out = pull_canon.apply_state(prior, live)
    assert out["review_state"] == "accepted"
    assert out["last_synced"] == "2020-01-01T00:00:00Z"


def test_already_dismissed_unchanged_does_not_restamp():
    prior = dict(BASE, review_state="dismissed", element_id=None,
                 review_note="dup", last_synced="2020-01-01T00:00:00Z")
    live = {"state": "dismissed", "element_id": None, "review_note": "dup",
            "determined": {}, "event_ids": {}}
    out = pull_canon.apply_state(prior, live)
    assert out["review_state"] == "dismissed"
    assert out["last_synced"] == "2020-01-01T00:00:00Z"


def test_scaffold_note_creates_minimal_file():
    live = {"state": "accepted", "element_id": "new-1", "name": "Hidden Cult",
            "kind": "faction", "element_kind": "Organization",
            "determined": {"organization_type": "Cult"}, "event_ids": {}}
    rel, text = pull_canon.scaffold_note("canticle:Factions/Hidden_Cult", live, "canticle")
    assert rel == "Factions/Hidden_Cult.md"
    assert text.startswith("---\ntype: faction\n")
    n = node.read_node(text)
    assert n["element_id"] == "new-1" and n["review_state"] == "accepted"
    assert n["element_kind"] == "Organization"
    assert "# Hidden Cult" in text


def _run_execute(monkeypatch, vault, live_by_ref):
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon, "_fetch_live",
                        lambda world, token, *, verify=True: live_by_ref)
    # The #153 liveness gate calls pull.live_element_ids separately from
    # _fetch_live; treat every element_id already in the fake queue as live so
    # it never runs against the network and never perturbs these tests' own
    # scaffold/traversal assertions.
    live_ids = {v.get("element_id") for v in live_by_ref.values() if v.get("element_id")}
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", lambda w, t: live_ids)
    rc = pull_canon.run(["w1", "--vault", str(vault), "--execute"])
    assert rc == 0


def test_dismiss_transition_pins_file_mtime(monkeypatch, tmp_path):
    # The accept/dismiss write must pin the file mtime to the fresh last_synced
    # stamp; otherwise mtime > last_synced leaves the note perpetually vault-dirty
    # and a dismissed suggestion gets re-filed on the next sync.
    vault = tmp_path / "vault"
    (vault / "Creatures").mkdir(parents=True)
    nd = {"world_id": "w1", "external_ref": "ns:Creatures/marsh-hag",
          "element_id": "e-77", "element_kind": "Creature", "review_state": "accepted",
          "last_synced": "2020-01-01T00:00:00Z", "review_note": "",
          "determined": {}, "relationships": [], "languages": []}
    p = vault / "Creatures/marsh-hag.md"
    p.write_text("---\ntype: creature\n" + node.emit_node(nd) + "---\nBody\n",
                 encoding="utf-8")
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(
        pull_canon, "_fetch_live",
        lambda world, token, *, verify=True: {
            "ns:Creatures/marsh-hag": {"state": "dismissed", "element_id": None,
                                       "review_note": "dup", "determined": {},
                                       "event_ids": {}}})
    # Keep the #153 liveness gate off the network for this dismissed-only fixture.
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", lambda w, t: {"e-77"})
    pull_canon.run(["w1", "--vault", str(vault), "--execute"])
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "dismissed"
    stamp = lww.parse_ts(out["last_synced"])
    assert stamp is not None
    assert os.path.getmtime(p) == stamp          # mtime pinned to the stamp


def test_run_baseline_stamps_matched_event_ids(monkeypatch, tmp_path, capsys):
    import json
    from mobrpg.commands import suggest
    vault = tmp_path / "space_game"
    (vault / "Characters/NPCs").mkdir(parents=True)
    (vault / "Factions & Organizations").mkdir(parents=True)
    (vault / "_meta").mkdir(parents=True)
    (vault / "_meta/mobrpg-map.json").write_text("{}", encoding="utf-8")

    corwin = {"world_id": "w1", "external_ref": "space_game:Characters/NPCs/Corwin Dace",
              "element_id": "corwin", "element_kind": "Person", "review_state": "accepted",
              "relationships": [{"predicate": "member_of", "target": "[[Halcyon]]",
                                 "event_type": "Membership", "event_id": None,
                                 "review_state": "pending"}],
              "languages": []}
    (vault / "Characters/NPCs/Corwin Dace.md").write_text(
        "---\ntype: npc\n" + node.emit_node(corwin) + "---\nBody\n", encoding="utf-8")
    halcyon = {"world_id": "w1", "external_ref": "space_game:Factions & Organizations/Halcyon",
               "element_id": "h", "element_kind": "Organization", "review_state": "accepted",
               "relationships": [], "languages": []}
    (vault / "Factions & Organizations/Halcyon.md").write_text(
        "---\ntype: faction\n" + node.emit_node(halcyon) + "---\nBody\n", encoding="utf-8")

    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    # canned upstream graph: one reified Membership event linking corwin↔h
    reified = {(frozenset({"corwin", "h"}), "Membership"): ["ev-9"]}
    monkeypatch.setattr(pull_canon.rel_baseline, "fetch_upstream",
                        lambda world, token, nodes: ({}, reified, {"corwin", "h"}))

    rc = pull_canon.run(["w1", "--vault", str(vault), "--baseline", "--execute"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "matched 1 pre-existing upstream relationship" in out
    nd = node.read_node((vault / "Characters/NPCs/Corwin Dace.md").read_text(encoding="utf-8"))
    assert nd["relationships"][0]["event_id"] == "ev-9"
    assert nd["relationships"][0]["review_state"] == "accepted"


def test_run_baseline_dry_run_writes_nothing(monkeypatch, tmp_path, capsys):
    from mobrpg import node as _n
    vault = tmp_path / "space_game"
    (vault / "Characters/NPCs").mkdir(parents=True)
    (vault / "_meta").mkdir(parents=True)
    (vault / "_meta/mobrpg-map.json").write_text("{}", encoding="utf-8")
    corwin = {"world_id": "w1", "external_ref": "space_game:Characters/NPCs/Corwin Dace",
              "element_id": "corwin", "element_kind": "Person", "review_state": "accepted",
              "relationships": [{"predicate": "member_of", "target": "[[Halcyon]]",
                                 "event_type": "Membership", "event_id": None,
                                 "review_state": "pending"}], "languages": []}
    p = vault / "Characters/NPCs/Corwin Dace.md"
    p.write_text("---\ntype: npc\n" + _n.emit_node(corwin) + "---\nBody\n", encoding="utf-8")
    before = p.read_text(encoding="utf-8")
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon.rel_baseline, "fetch_upstream",
                        lambda world, token, nodes: ({}, {}, set()))
    rc = pull_canon.run(["w1", "--vault", str(vault), "--baseline"])
    assert rc == 0
    assert "dry-run" in capsys.readouterr().out
    assert p.read_text(encoding="utf-8") == before


def test_run_does_not_scaffold_reified_event_ref(monkeypatch, tmp_path, capsys):
    # An Accepted reified-relationship Event ref (rel/ prefix) must never scaffold a note.
    ref = "canticle:rel/Characters/NPCs/Imogen_Bellamy/friend_of/nathanielrooke"
    live = {ref: {"state": "accepted", "element_id": "ev-1", "element_kind": "Person",
                  "determined": {}, "event_ids": {}}}
    _run_execute(monkeypatch, tmp_path, live)
    assert not (tmp_path / "rel").exists()
    assert list(tmp_path.rglob("*.md")) == []
    assert "0 node(s) updated" in capsys.readouterr().out


def test_run_skips_colonless_ref_without_crashing(monkeypatch, tmp_path, capsys):
    live = {"nocolonref": {"state": "accepted", "element_id": "el-9",
                           "element_kind": "Person", "determined": {}, "event_ids": {}}}
    _run_execute(monkeypatch, tmp_path, live)
    assert list(tmp_path.rglob("*.md")) == []
    assert "0 node(s) updated" in capsys.readouterr().out


def test_run_skips_traversal_ref(monkeypatch, tmp_path, capsys):
    vault = tmp_path / "vault"
    vault.mkdir()
    ref = "canticle:../evil"
    live = {ref: {"state": "accepted", "element_id": "el-x", "element_kind": "Person",
                  "determined": {}, "event_ids": {}}}
    _run_execute(monkeypatch, vault, live)
    assert not (tmp_path / "evil.md").exists()
    assert list(tmp_path.rglob("*.md")) == []
    assert "0 node(s) updated" in capsys.readouterr().out


# ---------------------------------------------------------------------------
# G1 — determined_from_element: rebuild ratified `determined` off a live element.
# Fixtures below are trimmed from real payloads captured 2026-07-19 against the
# Regency Cthulhu world (4b07d8dd-3da2-45fc-9ec5-6a45d21f1adb).
# ---------------------------------------------------------------------------

def _attr(source_type, name):
    return {"type": "Attribute", "source": {"type": source_type, "name": name}}


def test_determined_from_element_person_sex_race():
    el = {"type": "person", "name": "Miriam Doyle",
          "relations": [_attr("sex", "Female"), _attr("race", "Human")]}
    assert pull_canon.determined_from_element(el) == {"sex": "Female", "race": "Human"}


def test_determined_from_element_person_multi_profession_collapses():
    el = {"type": "person", "name": "Mr. Alfred Smythe",
          "relations": [_attr("race", "Human"), _attr("sex", "Male"),
                        _attr("profession", "Linguist"),
                        _attr("profession", "Cryptologist")]}
    out = pull_canon.determined_from_element(el)
    assert out["profession"] == "Cryptologist, Linguist"   # sorted, comma-joined
    assert out["race"] == "Human" and out["sex"] == "Male"


def test_determined_from_element_political_type():
    el = {"type": "political", "name": "Bath", "relations": [_attr("politicaltype", "Town")]}
    assert pull_canon.determined_from_element(el) == {"political_type": "Town"}


def test_determined_from_element_organization_type():
    el = {"type": "organization", "name": "The Aeternum Choir",
          "relations": [_attr("organizationtype", "Cult")]}
    assert pull_canon.determined_from_element(el) == {"organization_type": "Cult"}


def test_determined_from_element_item_type_from_attributes():
    el = {"type": "item", "name": "Liber Ivonis", "relations": [],
          "attributes": {"itemType": "Generic", "cost": 0.0, "weight": 0.0}}
    assert pull_canon.determined_from_element(el) == {"item_type": "Generic"}


def test_determined_from_element_landfeature_type_from_list():
    el = {"type": "landfeature", "name": "River Thames", "relations": [],
          "landFeatureTypes": ["River"]}
    assert pull_canon.determined_from_element(el) == {"land_feature_type": "River"}


def test_determined_from_element_no_classifiers_is_empty():
    el = {"type": "person", "name": "Nobody", "relations": []}
    assert pull_canon.determined_from_element(el) == {}


# ---------------------------------------------------------------------------
# G1 — _fetch_live: query all three states and verify accepted elements so the
# deleted / edited outcomes become reachable.
# ---------------------------------------------------------------------------

class _FakeApi:
    """Routes client._request by path. `elements` maps elementId -> payload;
    a missing id raises ApiError(404); ids in `errors` raise that status."""

    def __init__(self, by_state, elements=None, errors=None):
        self.by_state = by_state
        self.elements = elements or {}
        self.errors = errors or {}
        self.element_gets = []

    def __call__(self, method, path, *, token=None, **kw):
        if path.endswith("/suggestion"):
            return list(self.by_state.get(kw["query"]["reviewState"], []))
        # element GET: /world/<w>/<ep>/<id>
        rid = path.rsplit("/", 1)[1]
        self.element_gets.append(rid)
        if rid in self.errors:
            raise client.ApiError(self.errors[rid], "err", path)
        if rid not in self.elements:
            raise client.ApiError(404, "not found", path)
        return self.elements[rid]


def _sug(ext, rid, etype="Person", note=""):
    return {"externalRef": ext, "resultElementId": rid,
            "payload": {"data": {"type": etype}}, "reviewNote": note}


def test_fetch_live_queries_all_three_states(monkeypatch):
    fake = _FakeApi(by_state={
        "Accepted": [_sug("c:A", "el-a")],
        "Dismissed": [_sug("c:D", None, note="dup")],
        "Pending": [_sug("c:P", None)],
    }, elements={"el-a": {"type": "person", "relations": [_attr("race", "Human")]}})
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    live = pull_canon._fetch_live("w1", "tok")
    assert live["c:A"]["state"] == "accepted"
    assert live["c:D"]["state"] == "dismissed" and live["c:D"]["review_note"] == "dup"
    assert live["c:P"]["state"] == "pending"


def test_fetch_live_populates_determined_from_element(monkeypatch):
    fake = _FakeApi(
        by_state={"Accepted": [_sug("c:Bath", "el-bath", etype="Political")]},
        elements={"el-bath": {"type": "political",
                              "relations": [_attr("politicaltype", "Town")]}})
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    live = pull_canon._fetch_live("w1", "tok")
    assert live["c:Bath"]["determined"] == {"political_type": "Town"}
    assert live["c:Bath"]["element_id"] == "el-bath"


def test_fetch_live_404_element_marks_deleted(monkeypatch):
    fake = _FakeApi(by_state={"Accepted": [_sug("c:Gone", "el-gone")]}, elements={})
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    live = pull_canon._fetch_live("w1", "tok")
    assert live["c:Gone"]["state"] == "deleted"


def test_fetch_live_transient_error_stays_accepted_not_deleted(monkeypatch):
    # A 500/network error must NOT be mistaken for deletion (would clear element_id).
    fake = _FakeApi(by_state={"Accepted": [_sug("c:Blip", "el-blip")]},
                    errors={"el-blip": 500})
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    live = pull_canon._fetch_live("w1", "tok")
    assert fake.element_gets == ["el-blip"]      # verification was attempted
    assert live["c:Blip"]["state"] == "accepted"  # ...but a 500 is not a deletion
    assert live["c:Blip"]["determined"] == {}


def test_fetch_live_accepted_wins_over_resubmitted_pending(monkeypatch):
    # Same externalRef with both an Accepted row and a later Pending re-submission
    # must keep the authoritative Accepted outcome, not be clobbered by Pending.
    fake = _FakeApi(by_state={
        "Accepted": [_sug("c:Dup", "el-dup", etype="Political")],
        "Pending": [_sug("c:Dup", None, etype="Political")],
    }, elements={"el-dup": {"type": "political",
                            "relations": [_attr("politicaltype", "Town")]}})
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    live = pull_canon._fetch_live("w1", "tok")
    assert live["c:Dup"]["state"] == "accepted"
    assert live["c:Dup"]["determined"] == {"political_type": "Town"}


def test_fetch_live_no_verify_skips_element_fetch(monkeypatch):
    fake = _FakeApi(by_state={"Accepted": [_sug("c:A", "el-a")]},
                    elements={"el-a": {"type": "person", "relations": []}})
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    live = pull_canon._fetch_live("w1", "tok", verify=False)
    assert live["c:A"]["state"] == "accepted"
    assert fake.element_gets == []          # no element GET happened


def test_fetch_live_unknown_etype_skips_get_stays_accepted(monkeypatch):
    # A type with no TYPE_EP endpoint (e.g. a classifier Sex) can't be fetched;
    # it must stay plain-accepted without attempting (or mis-routing) a GET.
    fake = _FakeApi(by_state={"Accepted": [_sug("c:X", "el-x", etype="Sex")]})
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    live = pull_canon._fetch_live("w1", "tok")
    assert live["c:X"]["state"] == "accepted"
    assert fake.element_gets == []


# ---------------------------------------------------------------------------
# #140 — scaffolding must not mint junk notes, and must not mis-kind real ones.
# ---------------------------------------------------------------------------

def test_run_does_not_scaffold_desc_suggestion_ref(monkeypatch, tmp_path, capsys):
    """A `desc/` ref is a description-suggestion handle, not a note path.

    Observed 2026-07-26 against the Dead End vault: an accepted `suggest-desc`
    suggestion (`space_game:desc/Items & Artifacts/Type II3-A`) scaffolded a junk
    stub at `desc/Items & Artifacts/Type II3-A.md` for an element whose real note
    was already linked. `suggest-desc` is gone, but its accepted cards live in the
    review queue forever, so pull-canon keeps meeting them.
    """
    vault = tmp_path / "vault"
    (vault / "desc").mkdir(parents=True)          # even if the root exists, reject it
    ref = "space_game:desc/Items & Artifacts/Type II3-A"
    live = {ref: {"state": "accepted", "element_id": "el-d", "element_kind": "Item",
                  "determined": {}, "event_ids": {}}}
    _run_execute(monkeypatch, vault, live)
    assert list(vault.rglob("*.md")) == []
    assert "0 node(s) updated" in capsys.readouterr().out


def test_run_does_not_scaffold_into_an_unknown_root(monkeypatch, tmp_path, capsys):
    """Fail closed on ref namespaces we don't recognise.

    A prefix blocklist only rejects the shapes we already know about, so the next
    verb that mints a new ref namespace repeats #140. Scaffolding therefore
    requires the ref's first path segment to be a directory that already exists
    in the vault; anything else is reported, not created.
    """
    vault = tmp_path / "vault"
    (vault / "Characters" / "NPCs").mkdir(parents=True)
    ref = "space_game:sidecar/Characters/NPCs/Someone"
    live = {ref: {"state": "accepted", "element_id": "el-s", "element_kind": "Person",
                  "determined": {}, "event_ids": {}}}
    _run_execute(monkeypatch, vault, live)
    assert list(vault.rglob("*.md")) == []
    out = capsys.readouterr().out
    assert "0 node(s) updated" in out
    assert ref in out                             # surfaced, not silently dropped


def test_run_scaffolds_a_known_root_with_the_canon_kind(monkeypatch, tmp_path):
    """The scaffolded note takes its kind from canon, not from a Person default."""
    vault = tmp_path / "vault"
    (vault / "Items & Artifacts").mkdir(parents=True)
    ref = "space_game:Items & Artifacts/Stolen Transport"
    live = {ref: {"state": "accepted", "element_id": "el-i", "element_kind": "Item",
                  "name": "Stolen Transport", "determined": {}, "event_ids": {}}}
    _run_execute(monkeypatch, vault, live)
    p = vault / "Items & Artifacts" / "Stolen Transport.md"
    assert p.exists()
    text = p.read_text(encoding="utf-8")
    assert text.startswith("---\ntype: item\n")
    assert node.read_node(text)["element_kind"] == "Item"


def test_run_scaffolds_a_known_root_with_the_canon_name(monkeypatch, tmp_path):
    """The scaffolded note takes its title from canon's `name`, not from an
    underscore-mangled guess off the ref path.

    `test_run_scaffolds_a_known_root_with_the_canon_kind` happens to use a ref
    segment and a canon name that are textually identical once the ref's
    underscores are swapped for spaces, so it can't tell a real `name` lookup
    apart from the mangled-ref fallback. This uses a ref segment that mangles
    to something else entirely, so only the payload's `name` can produce the
    right title.
    """
    vault = tmp_path / "vault"
    (vault / "Items & Artifacts").mkdir(parents=True)
    ref = "space_game:Items & Artifacts/Stolen_Transport"
    live = {ref: {"state": "accepted", "element_id": "el-i", "element_kind": "Item",
                  "name": "The Purloined Skiff", "determined": {}, "event_ids": {}}}
    _run_execute(monkeypatch, vault, live)
    p = vault / "Items & Artifacts" / "Stolen_Transport.md"
    assert p.exists()
    text = p.read_text(encoding="utf-8")
    assert "# The Purloined Skiff" in text
    assert "# Stolen Transport" not in text     # not the mangled-ref fallback


# ---------------------------------------------------------------------------
# #202 — pull-canon must not scaffold a stub at a renamed/relinked note's OLD
# ref path. `relink` records the old path as `previous_ref`; pull-canon must
# read it before minting a duplicate note that forks the element in two.
# ---------------------------------------------------------------------------

def test_run_does_not_scaffold_over_a_relinked_notes_previous_ref(monkeypatch, tmp_path, capsys):
    """Repro from #202: Characters/NPCs/Monroe.md renamed to
    Characters/NPCs/Roselyn_Monroe.md via `relink`, filed upstream as an
    UpdateElement, and accepted. An OLDER Accepted suggestion whose externalRef
    is still the pre-rename path must be recognised as already reconciled by
    the renamed note's `previous_ref`, not scaffolded as a second note."""
    vault = tmp_path / "vault"
    (vault / "Characters" / "NPCs").mkdir(parents=True)
    nd = {"world_id": "w1", "external_ref": "space_game:Characters/NPCs/Roselyn_Monroe",
          "previous_ref": "space_game:Characters/NPCs/Monroe",
          "element_id": "el-monroe", "element_kind": "Person",
          "review_state": "accepted", "last_synced": "", "review_note": "",
          "determined": {}, "relationships": [], "languages": []}
    (vault / "Characters" / "NPCs" / "Roselyn_Monroe.md").write_text(
        "---\ntype: npc\n" + node.emit_node(nd) + "---\n# Roselyn Monroe\n",
        encoding="utf-8")
    old_ref = "space_game:Characters/NPCs/Monroe"
    live = {old_ref: {"state": "accepted", "element_id": "el-monroe",
                       "element_kind": "Person", "name": "Monroe",
                       "determined": {}, "event_ids": {}}}
    _run_execute(monkeypatch, vault, live)
    assert not (vault / "Characters" / "NPCs" / "Monroe.md").exists()
    out = capsys.readouterr().out
    assert "1 accepted ref(s) RECONCILED" in out
    assert "0 node(s) updated" in out


def test_run_does_not_scaffold_when_element_id_already_claimed(monkeypatch, tmp_path, capsys):
    """Symmetric case: an Accepted row already carries the linked note's
    element_id under a ref the note itself doesn't (yet) record as
    `previous_ref` or `external_ref` — still reconciled, not scaffolded."""
    vault = tmp_path / "vault"
    (vault / "Characters" / "NPCs").mkdir(parents=True)
    nd = {"world_id": "w1", "external_ref": "space_game:Characters/NPCs/Roselyn_Monroe",
          "element_id": "el-monroe", "element_kind": "Person",
          "review_state": "accepted", "last_synced": "", "review_note": "",
          "determined": {}, "relationships": [], "languages": []}
    (vault / "Characters" / "NPCs" / "Roselyn_Monroe.md").write_text(
        "---\ntype: npc\n" + node.emit_node(nd) + "---\n# Roselyn Monroe\n",
        encoding="utf-8")
    stray_ref = "space_game:Characters/NPCs/Some_Other_Path"
    live = {stray_ref: {"state": "accepted", "element_id": "el-monroe",
                        "element_kind": "Person", "name": "Monroe",
                        "determined": {}, "event_ids": {}}}
    _run_execute(monkeypatch, vault, live)
    assert not (vault / "Characters" / "NPCs" / "Some_Other_Path.md").exists()
    out = capsys.readouterr().out
    assert "RECONCILED" in out
    assert "0 node(s) updated" in out


def test_run_scaffolds_a_different_element_accepted_at_a_renamed_notes_previous_ref(
        monkeypatch, tmp_path, capsys):
    """A ref match alone must not reconcile: ref REUSE is not identity. If a
    genuinely DIFFERENT element (a different element_id) was separately
    accepted at the OLD path a renamed note's `previous_ref` happens to
    record, that element has no note of its own yet and must be scaffolded
    (or at minimum reported by name) — never silently folded into the
    renamed note's count."""
    vault = tmp_path / "vault"
    (vault / "Characters" / "NPCs").mkdir(parents=True)
    nd = {"world_id": "w1", "external_ref": "space_game:Characters/NPCs/Roselyn_Monroe",
          "previous_ref": "space_game:Characters/NPCs/Monroe",
          "element_id": "el-monroe", "element_kind": "Person",
          "review_state": "accepted", "last_synced": "", "review_note": "",
          "determined": {}, "relationships": [], "languages": []}
    (vault / "Characters" / "NPCs" / "Roselyn_Monroe.md").write_text(
        "---\ntype: npc\n" + node.emit_node(nd) + "---\n# Roselyn Monroe\n",
        encoding="utf-8")
    old_ref = "space_game:Characters/NPCs/Monroe"
    # A DIFFERENT element (el-someone-else, not el-monroe) is what's Accepted
    # at that old ref this time.
    live = {old_ref: {"state": "accepted", "element_id": "el-someone-else",
                       "element_kind": "Person", "name": "Someone Else",
                       "determined": {}, "event_ids": {}}}
    _run_execute(monkeypatch, vault, live)
    out = capsys.readouterr().out
    assert "RECONCILED" not in out
    p = vault / "Characters" / "NPCs" / "Monroe.md"
    assert p.exists()                                   # scaffolded, not swallowed
    assert node.read_node(p.read_text(encoding="utf-8"))["element_id"] == "el-someone-else"


def test_fetch_live_carries_element_kind_and_name_into_the_summary(monkeypatch):
    """`_fetch_live` never populated kind or name, so every scaffolded note fell
    through `scaffold_note`'s defaults to Person/npc and an underscore-mangled
    name derived from the ref — regardless of what canon actually accepted."""
    fake = _FakeApi(
        by_state={"Accepted": [dict(_sug("c:Items/Relic", "el-r", etype="Item"),
                                    payload={"data": {"type": "Item"},
                                             "name": "The Relic"})]},
        elements={"el-r": {"type": "item", "relations": []}})
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    live = pull_canon._fetch_live("w1", "tok")
    assert live["c:Items/Relic"]["element_kind"] == "Item"
    assert live["c:Items/Relic"]["name"] == "The Relic"


# ---------------------------------------------------------------------------
# #141 (second half) — deletions that happen OUTSIDE the suggestion queue.
# `_fetch_live` only sees elements that came through review, so an element Tim
# deletes directly is reported by `whats-new` and then never flagged on its node.
# ---------------------------------------------------------------------------

def _linked_vault(tmp_path, *pairs):
    vault = tmp_path / "vault"
    (vault / "Characters" / "NPCs").mkdir(parents=True)
    for name, eid in pairs:
        nd = {"world_id": "w1", "external_ref": f"ns:Characters/NPCs/{name}",
              "element_id": eid, "element_kind": "Person", "review_state": "accepted",
              "last_synced": "", "review_note": "", "determined": {},
              "relationships": [], "languages": []}
        (vault / "Characters" / "NPCs" / f"{name}.md").write_text(
            "---\ntype: npc\n" + node.emit_node(nd) + "---\nBody\n", encoding="utf-8")
    return vault


def test_reconcile_deletions_flags_a_node_gone_from_upstream(monkeypatch, tmp_path, capsys):
    vault = _linked_vault(tmp_path, ("Alive", "el-live"), ("Six Field Sundries", "el-gone"))
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", lambda w, t: {"el-live"})
    rc = pull_canon.run(["w1", "--vault", str(vault), "--reconcile-deletions", "--execute"])
    assert rc == 0
    gone = node.read_node(
        (vault / "Characters/NPCs/Six Field Sundries.md").read_text(encoding="utf-8"))
    assert gone["review_state"] == "deleted" and gone["element_id"] is None
    still = node.read_node((vault / "Characters/NPCs/Alive.md").read_text(encoding="utf-8"))
    assert still["review_state"] == "accepted" and still["element_id"] == "el-live"
    assert "Six Field Sundries" in capsys.readouterr().out


def test_reconcile_deletions_is_dry_run_by_default(monkeypatch, tmp_path, capsys):
    vault = _linked_vault(tmp_path, ("Ghost", "el-gone"))
    before = (vault / "Characters/NPCs/Ghost.md").read_text(encoding="utf-8")
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", lambda w, t: {"el-other"})
    assert pull_canon.run(["w1", "--vault", str(vault), "--reconcile-deletions"]) == 0
    assert (vault / "Characters/NPCs/Ghost.md").read_text(encoding="utf-8") == before
    assert "dry-run" in capsys.readouterr().out


def test_reconcile_deletions_aborts_rather_than_flag_everything(monkeypatch, tmp_path, capsys):
    """A failed or truncated read looks exactly like "canon deleted everything".

    `pull._list_all` swallows every exception and returns [], so a transient
    failure on one kind would otherwise flag every note of that kind deleted.
    The pass must abort on an unreadable world, not act on it.
    """
    vault = _linked_vault(tmp_path, ("Ghost", "el-1"))
    before = (vault / "Characters/NPCs/Ghost.md").read_text(encoding="utf-8")
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")

    def _boom(world, token):
        raise client.ApiError(503, "upstream down", "/world/w1/person")
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", _boom)
    rc = pull_canon.run(["w1", "--vault", str(vault), "--reconcile-deletions", "--execute"])
    assert rc == 1
    assert (vault / "Characters/NPCs/Ghost.md").read_text(encoding="utf-8") == before


def test_reconcile_deletions_refuses_an_empty_world(monkeypatch, tmp_path):
    vault = _linked_vault(tmp_path, ("Ghost", "el-1"))
    before = (vault / "Characters/NPCs/Ghost.md").read_text(encoding="utf-8")
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", lambda w, t: set())
    rc = pull_canon.run(["w1", "--vault", str(vault), "--reconcile-deletions", "--execute"])
    assert rc == 1
    assert (vault / "Characters/NPCs/Ghost.md").read_text(encoding="utf-8") == before


def test_reconcile_deletions_is_idempotent(monkeypatch, tmp_path, capsys):
    vault = _linked_vault(tmp_path, ("Ghost", "el-1"))
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", lambda w, t: {"el-other"})
    pull_canon.run(["w1", "--vault", str(vault), "--reconcile-deletions", "--execute"])
    after = (vault / "Characters/NPCs/Ghost.md").read_text(encoding="utf-8")
    # element_id is cleared, so the note is no longer "linked" — a second pass is a no-op.
    pull_canon.run(["w1", "--vault", str(vault), "--reconcile-deletions", "--execute"])
    assert (vault / "Characters/NPCs/Ghost.md").read_text(encoding="utf-8") == after


# ---------------------------------------------------------------------------
# #153 — the main review-queue pass gates `live_by_ref` on world liveness
# before apply_state runs, so a still-Accepted create row whose element left
# the world can't re-stamp a dead id onto a node `--reconcile-deletions`
# already flagged deleted.
# ---------------------------------------------------------------------------

def test_accepted_row_with_dead_element_flags_deleted(monkeypatch, tmp_path):
    vault = tmp_path / "vault"
    (vault / "Characters" / "NPCs").mkdir(parents=True)

    # Node already correctly flagged: review_state deleted, element_id null.
    dead_nd = {"world_id": "w1", "external_ref": "ns:Characters/NPCs/Dead_Guy",
               "element_id": None, "element_kind": "Person", "review_state": "deleted",
               "last_synced": "", "review_note": "", "determined": {},
               "relationships": [], "languages": []}
    dead_path = vault / "Characters" / "NPCs" / "Dead_Guy.md"
    dead_path.write_text("---\ntype: npc\n" + node.emit_node(dead_nd) + "---\nBody\n",
                         encoding="utf-8")

    # A node whose element IS in the live set: stays accepted.
    live_nd = {"world_id": "w1", "external_ref": "ns:Characters/NPCs/Live_Guy",
               "element_id": "e-live", "element_kind": "Person", "review_state": "accepted",
               "last_synced": "2020-01-01T00:00:00Z", "review_note": "", "determined": {},
               "relationships": [], "languages": []}
    live_path = vault / "Characters" / "NPCs" / "Live_Guy.md"
    live_path.write_text("---\ntype: npc\n" + node.emit_node(live_nd) + "---\nBody\n",
                         encoding="utf-8")

    # Queue still holds the Accepted create with resultElementId e-dead for the
    # deleted node, and an Accepted row for the live node.
    live_by_ref = {
        "ns:Characters/NPCs/Dead_Guy": {"state": "accepted", "element_id": "e-dead",
                                        "element_kind": "Person", "determined": {},
                                        "event_ids": {}},
        "ns:Characters/NPCs/Live_Guy": {"state": "accepted", "element_id": "e-live",
                                        "element_kind": "Person", "determined": {},
                                        "event_ids": {}},
    }
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon, "_fetch_live",
                        lambda world, token, *, verify=True: live_by_ref)
    # live_element_ids returns a non-empty set NOT containing e-dead.
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", lambda w, t: {"e-live"})

    rc = pull_canon.run(["w1", "--vault", str(vault), "--execute"])
    assert rc == 0

    # The node must STAY deleted (not resurrect).
    dead_out = node.read_node(dead_path.read_text(encoding="utf-8"))
    assert dead_out["review_state"] == "deleted"
    assert dead_out["element_id"] is None

    live_out = node.read_node(live_path.read_text(encoding="utf-8"))
    assert live_out["review_state"] == "accepted"
    assert live_out["element_id"] == "e-live"


def test_unreadable_live_ids_skips_gate_with_warning(monkeypatch, tmp_path, capsys):
    vault = tmp_path / "vault"
    (vault / "Characters" / "NPCs").mkdir(parents=True)
    nd = {"world_id": "w1", "external_ref": "ns:Characters/NPCs/Maybe_Dead",
          "element_id": "e-old", "element_kind": "Person", "review_state": "accepted",
          "last_synced": "2020-01-01T00:00:00Z", "review_note": "", "determined": {},
          "relationships": [], "languages": []}
    path = vault / "Characters" / "NPCs" / "Maybe_Dead.md"
    path.write_text("---\ntype: npc\n" + node.emit_node(nd) + "---\nBody\n", encoding="utf-8")

    live_by_ref = {
        "ns:Characters/NPCs/Maybe_Dead": {"state": "accepted", "element_id": "e-new",
                                          "element_kind": "Person", "determined": {},
                                          "event_ids": {}},
    }
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon, "_fetch_live",
                        lambda world, token, *, verify=True: live_by_ref)

    def _boom(world, token):
        raise client.ApiError(503, "upstream down", "/world/w1/person")
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", _boom)

    rc = pull_canon.run(["w1", "--vault", str(vault), "--execute"])
    assert rc == 0

    # pull.live_element_ids raises ApiError -> pass runs as before (no
    # deletion gating), and a WARNING line is printed to stderr.
    err = capsys.readouterr().err
    assert "WARNING" in err

    out = node.read_node(path.read_text(encoding="utf-8"))
    assert out["review_state"] == "accepted"
    assert out["element_id"] == "e-new"


def test_no_verify_never_calls_live_element_ids(monkeypatch, tmp_path):
    # Guards a future refactor moving the #153 liveness-gate call outside the
    # `if not args.no_verify:` guard: with --no-verify, pull.live_element_ids
    # must not even be asked.
    vault = tmp_path / "vault"
    (vault / "Characters" / "NPCs").mkdir(parents=True)
    nd = {"world_id": "w1", "external_ref": "ns:Characters/NPCs/Some_Guy",
          "element_id": "e-old", "element_kind": "Person", "review_state": "accepted",
          "last_synced": "2020-01-01T00:00:00Z", "review_note": "", "determined": {},
          "relationships": [], "languages": []}
    path = vault / "Characters" / "NPCs" / "Some_Guy.md"
    path.write_text("---\ntype: npc\n" + node.emit_node(nd) + "---\nBody\n", encoding="utf-8")

    live_by_ref = {
        "ns:Characters/NPCs/Some_Guy": {"state": "accepted", "element_id": "e-new",
                                        "element_kind": "Person", "determined": {},
                                        "event_ids": {}},
    }
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon, "_fetch_live",
                        lambda world, token, *, verify=True: live_by_ref)

    calls = []

    def _spy(w, t):
        calls.append((w, t))
        raise AssertionError("live_element_ids must not be called under --no-verify")
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", _spy)

    rc = pull_canon.run(["w1", "--vault", str(vault), "--no-verify", "--execute"])
    assert rc == 0
    assert calls == []

    out = node.read_node(path.read_text(encoding="utf-8"))
    assert out["review_state"] == "accepted"
    assert out["element_id"] == "e-new"


def test_live_element_ids_raises_instead_of_returning_a_short_set(monkeypatch):
    from mobrpg.commands import pull as pull_mod
    calls = []

    def fake(method, path, *, token=None, query=None, **kw):
        calls.append(path)
        if path.endswith("/organization"):
            raise client.ApiError(500, "boom", path)
        return {"content": [{"id": "e1"}], "page": {"totalPages": 1}}
    monkeypatch.setattr(pull_mod.client, "_request", fake)
    with pytest.raises(client.ApiError):
        pull_mod.live_element_ids("w1", "tok")


def test_live_element_ids_tolerates_a_kind_with_an_empty_body(monkeypatch):
    """A kind holding no elements answers with an empty/non-JSON body, which the
    client surfaces as ValueError. That is "no rows", not "the world is
    unreadable" — the Space world's /race endpoint does exactly this, and
    treating it as a failure aborted `--reconcile-deletions` on every run.
    An ApiError still propagates, because that IS a failed read.
    """
    from mobrpg.commands import pull as pull_mod

    def fake(method, path, *, token=None, query=None, **kw):
        if path.endswith("/race"):
            raise ValueError("Expecting value: line 1 column 1 (char 0)")
        return {"content": [{"id": f"{path.rsplit('/', 1)[1]}-1"}],
                "page": {"totalPages": 1}}
    monkeypatch.setattr(pull_mod.client, "_request", fake)
    ids = pull_mod.live_element_ids("w1", "tok")
    assert "person-1" in ids and "item-1" in ids
    assert not any(i.startswith("race") for i in ids)


def test_live_element_ids_follows_pagination(monkeypatch):
    from mobrpg.commands import pull as pull_mod

    def fake(method, path, *, token=None, query=None, **kw):
        page = (query or {}).get("page", 0)
        return {"content": [{"id": f"{path.rsplit('/', 1)[1]}-{page}"}],
                "page": {"totalPages": 2}}
    monkeypatch.setattr(pull_mod.client, "_request", fake)
    ids = pull_mod.live_element_ids("w1", "tok")
    assert "person-0" in ids and "person-1" in ids


def _attr(src_type, name):
    return {"id": "r", "type": "Attribute", "sourceId": "s", "targetId": "t",
            "source": {"type": src_type, "name": name}}


def test_canon_determined_reads_the_relation_endpoint_not_the_element():
    """GET /world/{id}/{kind}/{eid} returns `relations: []` for these elements —
    an empty stub, not an empty truth. Deriving `determined` from the element
    payload concludes every classifier was removed upstream and would wipe the
    block on every linked node. The /relation rows carry the real edges."""
    from mobrpg.commands import pull_canon
    # the element payload lies
    assert pull_canon.determined_from_element({"relations": []}) == {}
    # the relation rows tell the truth
    rows = [_attr("PoliticalType", "Gate")]
    assert pull_canon.determined_from_element({"relations": rows}) == {"political_type": "Gate"}


def test_refresh_only_overwrites_keys_canon_has_an_opinion_on(monkeypatch, tmp_path):
    """Canon silence is not contradiction. Many elements carry no classifier
    upstream at all, and a local value may be a proposal not yet pushed, so a
    key canon says nothing about must survive."""
    from mobrpg.commands import pull_canon
    old = {"political_type": "Hyperspace Gate", "profession": "Gatekeeper"}
    canon = pull_canon.determined_from_element({"relations": [_attr("PoliticalType", "Gate")]})
    merged = dict(old)
    merged.update(canon)
    assert merged == {"political_type": "Gate", "profession": "Gatekeeper"}


# ---------------------------------------------------------------------------
# #151 — updates carry their own `upd/<relpath>#<hash>` ref namespace, so an
# accept/dismiss of one update never burns the note's create ref. pull-canon
# maps such a ref back to its note and adjudicates the push the note is actually
# waiting on — the one whose ref it recorded in `pending_ref`.
# ---------------------------------------------------------------------------

def test_upd_ref_never_scaffolds(tmp_path):
    # `upd` exists as a real directory here, so the fail-closed known-root rule
    # would ADMIT this ref; what rejects it is the reserved-roots blocklist.
    (tmp_path / "upd").mkdir()
    assert not pull_canon._scaffoldable("ns:upd/People/x#abc123def456", str(tmp_path))


def test_note_ref_strips_upd_namespace():
    assert pull_canon._note_ref("ns:upd/People/x#abc123def456") == "ns:People/x"
    assert pull_canon._note_ref("ns:People/x") == "ns:People/x"
    assert pull_canon._note_ref("ns:rel/People/x") == "ns:rel/People/x"


REF_A = "ns:upd/Creatures/marsh-hag#aaaaaaaaaaaa"
REF_B = "ns:upd/Creatures/marsh-hag#bbbbbbbbbbbb"
# The REAL digest `sync._build_suggestion` would compute for
# `_pending_push_vault`'s default body ("Body\n" -> push candidate "Body") —
# sha256("Body").hexdigest()[:12]. Needed wherever a test wants the
# accepted-branch edit-guard (CodeRabbit #4093604375) to see the body as
# UNCHANGED since the push, so mtime pinning proceeds; REF_A/REF_B are
# opaque placeholders everywhere else, since most tests here don't touch
# that guard at all.
REF_A_MATCH = "ns:upd/Creatures/marsh-hag#6ccaa6415b5e"


def _pending_push_vault(tmp_path, pending_ref=REF_A, name="marsh-hag"):
    """A note in the state `sync` leaves behind after filing an update: a linked
    node marked review_state pending, recording the update ref it awaits."""
    vault = tmp_path / "vault"
    (vault / "Creatures").mkdir(parents=True)
    nd = {"world_id": "w1", "external_ref": f"ns:Creatures/{name}",
          "element_id": "e-77", "element_kind": "Creature", "review_state": "pending",
          "last_synced": "2020-01-01T00:00:00Z", "review_note": "",
          "determined": {}, "relationships": [], "languages": []}
    if pending_ref is not None:
        nd["pending_ref"] = pending_ref
    p = vault / "Creatures" / f"{name}.md"
    p.write_text("---\ntype: creature\n" + node.emit_node(nd) + "---\nBody\n",
                 encoding="utf-8")
    return vault, p


def _queue(monkeypatch, by_state, elements=None):
    fake = _FakeApi(by_state=by_state, elements=elements or {})
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    return fake


def test_accepted_upd_suggestion_adjudicates_pending_note(tmp_path, monkeypatch):
    # Uses REF_A_MATCH (not REF_A) so the accepted-branch edit-guard sees the
    # body as unchanged since the push and actually pins mtime, which is
    # part of what this test verifies.
    vault, p = _pending_push_vault(tmp_path, pending_ref=REF_A_MATCH)
    _queue(monkeypatch, {"Accepted": [_sug(REF_A_MATCH, "e-77", etype="Creature")]},
           elements={"e-77": {"type": "creature", "relations": []}})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "accepted"
    assert out.get("pending_ref", "") == ""            # claim released
    stamp = lww.parse_ts(out["last_synced"])
    assert stamp is not None and os.path.getmtime(p) == stamp   # mtime pinned


def test_upd_accept_does_not_advance_last_synced(tmp_path, monkeypatch):
    """#190/#193: an accept must NOT stamp last_synced to "now" (or to the
    element's CURRENT lastModified at pull-canon time) — either one can trail
    the accept by any amount, and if the owner edits again in that window a
    fresh-looking stamp would mark that later edit as already-synced and
    swallow it forever. last_synced stays at its pre-push value; a fixed
    fake `lastModified` on the element proves the stamp isn't derived from
    it either. Uses REF_A_MATCH so the edit-guard sees the body unchanged
    and mtime pinning proceeds — that pin is what this test checks."""
    vault, p = _pending_push_vault(tmp_path, pending_ref=REF_A_MATCH)
    _queue(monkeypatch, {"Accepted": [_sug(REF_A_MATCH, "e-77", etype="Creature")]},
           elements={"e-77": {"type": "creature", "relations": [],
                              "lastModified": "2020-03-15T09:30:00Z"}})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "accepted"
    # Unchanged from _pending_push_vault's fixture value — not "now", not the
    # element's lastModified.
    assert out["last_synced"] == "2020-01-01T00:00:00Z"
    stamp = lww.parse_ts(out["last_synced"])
    assert os.path.getmtime(p) == stamp                # mtime pinned to it too


# ---------------------------------------------------------------------------
# CodeRabbit #4093604375 — a note sits EDITABLE the whole time it's `pending`
# (`sync` holds a pending note; nothing stops the GM editing its body before
# pull-canon ever runs). Pinning mtime to the stale pre-push last_synced
# regardless would mask that edit as clean: the next `sync decide` would read
# vault-clean + server-dirty (a bare `pull`), and the strict compare —
# correctly seeing the edited body differ from the server's pre-edit copy —
# would have `_pull_body` silently overwrite the GM's edit. The accepted
# branch now rebuilds the push candidate from the CURRENT body and only pins
# mtime when its digest still matches the one `pending_ref` recorded.
# ---------------------------------------------------------------------------

def test_upd_accept_skips_the_mtime_pin_when_the_body_moved_since_the_push(
        tmp_path, monkeypatch):
    # REF_A (not REF_A_MATCH) never matches ANY real digest, which is
    # equivalent to "the body has moved since the push" from the edit
    # guard's point of view — it must not pin mtime.
    vault, p = _pending_push_vault(tmp_path, pending_ref=REF_A)
    before_mtime = os.path.getmtime(p)
    _queue(monkeypatch, {"Accepted": [_sug(REF_A, "e-77", etype="Creature")]},
           elements={"e-77": {"type": "creature", "relations": []}})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "accepted"
    # last_synced is untouched (per #190/#193) but mtime is NOT pinned to
    # it — the file's real mtime survives, later than the stamp, so the
    # note still reads vault-dirty.
    assert out["last_synced"] == "2020-01-01T00:00:00Z"
    assert os.path.getmtime(p) != lww.parse_ts(out["last_synced"])
    assert os.path.getmtime(p) >= before_mtime


def test_edit_made_while_pending_survives_accept_and_the_next_sync(
        tmp_path, monkeypatch):
    """Full pipeline repro for CodeRabbit #4093604375: sync files a push,
    the GM edits the note's body while it sits `pending` (nothing prevents
    this), mobRPG accepts the ORIGINAL (pre-edit) push, pull-canon
    adjudicates it, and the NEXT sync run must not silently discard the
    edit — it has to surface it (push/conflict), never a quiet pull."""
    vault = tmp_path / "vault"
    (vault / "Creatures").mkdir(parents=True)
    nd = {"world_id": "w1", "external_ref": "ns:Creatures/marsh-hag",
          "element_id": "e-77", "element_kind": "Creature",
          "review_state": "accepted", "last_synced": "2020-01-01T00:00:00Z",
          "review_note": "", "determined": {}, "relationships": [],
          "languages": []}
    p = vault / "Creatures" / "marsh-hag.md"
    p.write_text("---\ntype: creature\n" + node.emit_node(nd) +
                 "---\n\nOriginal prose.\n", encoding="utf-8")
    ls = lww.parse_ts("2020-01-01T00:00:00Z")
    os.utime(p, (ls, ls))

    # Phase 1: sync files a push for "Original prose." — the note goes
    # `pending`, carrying the REAL digest of what was actually sent.
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    stale_detail = {"description": "<p>irrelevant — server not dirty yet</p>",
                    "lastModified": "2020-01-01T00:00:00Z"}
    monkeypatch.setattr(client, "_request",
                        lambda m, path, **k: stale_detail if m == "GET" else {})
    submitted: list = []
    monkeypatch.setattr(
        sync_cmd.submit_batch, "submit",
        lambda world, req, execute, index=None: submitted.append(req) or {})
    os.utime(p, None)                          # vault-dirty relative to last_synced
    assert sync_cmd.run(["w1", "--vault", str(vault), "--execute"]) == 0
    assert len(submitted) == 1
    pushed_ref = submitted[0]["suggestions"][0]["externalRef"]
    pending = node.read_node(p.read_text(encoding="utf-8"))
    assert pending["review_state"] == "pending"
    assert pending["pending_ref"] == pushed_ref

    # Phase 2: the GM edits the body WHILE it's pending — `sync` holds a
    # pending note (Behavior 1), so nothing stops this.
    txt = p.read_text(encoding="utf-8")
    edited = txt.replace("Original prose.", "Original prose, now with a twist.")
    assert edited != txt
    p.write_text(edited, encoding="utf-8")

    # Phase 3: mobRPG accepts the ORIGINAL push (the edit above never
    # reached it) — pull-canon adjudicates.
    fake = _FakeApi(by_state={"Accepted": [_sug(pushed_ref, "e-77", etype="Creature")]},
                    elements={"e-77": {"type": "creature", "relations": []}})
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "accepted"
    assert out.get("pending_ref", "") == ""
    # The edit-guard must NOT have pinned mtime backward to the stale
    # last_synced, or the edit below would never even be visible to sync.
    assert os.path.getmtime(p) > lww.parse_ts(out["last_synced"])

    # Phase 4: sync runs again. The server holds the ORIGINAL (pre-edit)
    # description with `lastModified` at accept time — well past
    # last_synced. Both sides are now dirty; the edit must survive.
    accepted_detail = {"description": "Original prose.", "descriptionType": "Markdown",
                       "lastModified": "2026-08-01T00:00:00Z"}
    monkeypatch.setattr(client, "_request",
                        lambda m, path, **k: accepted_detail if m == "GET" else {})
    submitted2: list = []
    monkeypatch.setattr(
        sync_cmd.submit_batch, "submit",
        lambda world, req, execute, index=None: submitted2.append(req) or {})
    assert sync_cmd.run(["w1", "--vault", str(vault), "--execute"]) == 0
    after = p.read_text(encoding="utf-8")
    assert "now with a twist" in after          # the edit was NOT overwritten


def test_unedited_note_still_reads_in_sync_after_accept_and_the_next_sync(
        tmp_path, monkeypatch):
    """The counterpart to the edit-preservation test above: with NO edit
    during the pending window, the edit guard's digest check matches, mtime
    pins normally, and the next sync still reads the accepted push as a
    harmless echo (in-sync, re-stamp only) — not a pull, not a push."""
    vault = tmp_path / "vault"
    (vault / "Creatures").mkdir(parents=True)
    nd = {"world_id": "w1", "external_ref": "ns:Creatures/marsh-hag",
          "element_id": "e-77", "element_kind": "Creature",
          "review_state": "accepted", "last_synced": "2020-01-01T00:00:00Z",
          "review_note": "", "determined": {}, "relationships": [],
          "languages": []}
    p = vault / "Creatures" / "marsh-hag.md"
    p.write_text("---\ntype: creature\n" + node.emit_node(nd) +
                 "---\n\nOriginal prose.\n", encoding="utf-8")
    ls = lww.parse_ts("2020-01-01T00:00:00Z")
    os.utime(p, (ls, ls))

    # Phase 1: sync files a push for "Original prose." — no edit follows.
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    stale_detail = {"description": "<p>irrelevant — server not dirty yet</p>",
                    "lastModified": "2020-01-01T00:00:00Z"}
    monkeypatch.setattr(client, "_request",
                        lambda m, path, **k: stale_detail if m == "GET" else {})
    submitted: list = []
    monkeypatch.setattr(
        sync_cmd.submit_batch, "submit",
        lambda world, req, execute, index=None: submitted.append(req) or {})
    os.utime(p, None)
    assert sync_cmd.run(["w1", "--vault", str(vault), "--execute"]) == 0
    assert len(submitted) == 1
    pushed_ref = submitted[0]["suggestions"][0]["externalRef"]

    # Phase 2: mobRPG accepts it — pull-canon adjudicates. No local edit.
    fake = _FakeApi(by_state={"Accepted": [_sug(pushed_ref, "e-77", etype="Creature")]},
                    elements={"e-77": {"type": "creature", "relations": []}})
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon.client, "_request", fake)
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "accepted"
    # Digest matched (body unchanged) — mtime IS pinned to last_synced.
    assert os.path.getmtime(p) == lww.parse_ts(out["last_synced"])

    # Phase 3: sync runs again. Server holds exactly the pushed content,
    # `lastModified` at accept time. Must read in-sync — no overwrite, no
    # suggestion, just a re-stamp.
    accepted_detail = {"description": "Original prose.", "descriptionType": "Markdown",
                       "lastModified": "2026-08-01T00:00:00Z"}
    monkeypatch.setattr(client, "_request",
                        lambda m, path, **k: accepted_detail if m == "GET" else {})
    submitted2: list = []
    monkeypatch.setattr(
        sync_cmd.submit_batch, "submit",
        lambda world, req, execute, index=None: submitted2.append(req) or {})
    before = p.read_text(encoding="utf-8")
    assert sync_cmd.run(["w1", "--vault", str(vault), "--execute"]) == 0
    after = p.read_text(encoding="utf-8")
    assert not submitted2                       # no suggestion filed
    assert "Original prose." in after and "Original prose." in before


def test_dismissed_upd_suggestion_clears_pending(tmp_path, monkeypatch):
    vault, p = _pending_push_vault(tmp_path)
    _queue(monkeypatch, {"Dismissed": [_sug(REF_A, None, etype="Creature",
                                            note="not canon")]})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "dismissed"
    assert out["review_note"] == "not canon"
    assert out["last_synced"] not in ("", "2020-01-01T00:00:00Z")
    assert out.get("pending_ref", "") == ""


def test_pending_upd_suggestion_leaves_the_note_alone(tmp_path, monkeypatch, capsys):
    vault, p = _pending_push_vault(tmp_path)
    before = p.read_text(encoding="utf-8")
    _queue(monkeypatch, {"Pending": [_sug(REF_A, None, etype="Creature")]})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    assert p.read_text(encoding="utf-8") == before
    assert "0 node(s) updated" in capsys.readouterr().out


def test_stale_terminal_upd_row_does_not_adjudicate_a_newer_push(tmp_path, monkeypatch,
                                                                 capsys):
    """Accepted/Dismissed rows live in the queue forever.

    After accept -> re-edit -> re-push, the note is pending on a NEW ref while the
    OLD terminal row still answers for the same note path. Matching on the note
    path alone let that stale row adjudicate the new episode — stamping a verdict
    (and, when dismissed, a review note) the GM never gave to this content, and
    leaving the real row unreviewable. Only the ref the note is waiting on counts.
    """
    vault, p = _pending_push_vault(tmp_path, pending_ref=REF_B)
    before = p.read_text(encoding="utf-8")
    _queue(monkeypatch, {"Accepted": [_sug(REF_A, "e-77", etype="Creature")]},
           elements={"e-77": {"type": "creature", "relations": []}})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    assert p.read_text(encoding="utf-8") == before      # still pending on REF_B
    assert "0 node(s) updated" in capsys.readouterr().out


def test_only_the_awaited_row_adjudicates_when_several_are_queued(tmp_path, monkeypatch):
    # The stale accepted row (REF_A) and the awaited dismissed one (REF_B) both
    # answer for this note; the note's own pending_ref decides which wins.
    vault, p = _pending_push_vault(tmp_path, pending_ref=REF_B)
    _queue(monkeypatch,
           {"Accepted": [_sug(REF_A, "e-77", etype="Creature")],
            "Dismissed": [_sug(REF_B, None, etype="Creature", note="stale prose")]},
           elements={"e-77": {"type": "creature", "relations": []}})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "dismissed"
    assert out["review_note"] == "stale prose"
    assert out.get("pending_ref", "") == ""


def test_legacy_pending_note_without_pending_ref_is_not_adjudicated(tmp_path, monkeypatch,
                                                                    capsys):
    # A note pushed before #151 records no pending_ref; its adjudication belongs to
    # the create-ref/apply_state path, not to a guess from an upd row.
    vault, p = _pending_push_vault(tmp_path, pending_ref=None)
    before = p.read_text(encoding="utf-8")
    _queue(monkeypatch, {"Accepted": [_sug(REF_A, "e-77", etype="Creature")]},
           elements={"e-77": {"type": "creature", "relations": []}})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    assert p.read_text(encoding="utf-8") == before
    assert "0 node(s) updated" in capsys.readouterr().out


def test_upd_ref_dry_run_writes_nothing_and_counts_what_execute_would(tmp_path,
                                                                      monkeypatch, capsys):
    # Several upd rows for one note must not inflate the dry-run count above the
    # one node --execute would actually write.
    vault, p = _pending_push_vault(tmp_path, pending_ref=REF_B)
    before = p.read_text(encoding="utf-8")
    _queue(monkeypatch,
           {"Accepted": [_sug(REF_A, "e-77", etype="Creature")],
            "Dismissed": [_sug(REF_B, None, etype="Creature", note="not canon")]},
           elements={"e-77": {"type": "creature", "relations": []}})
    assert pull_canon.run(["w1", "--vault", str(vault)]) == 0
    dry = capsys.readouterr().out
    assert p.read_text(encoding="utf-8") == before
    assert "dry-run" in dry and "1 node(s) updated" in dry

    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    assert "1 node(s) updated" in capsys.readouterr().out      # same count, now real


def test_upd_row_without_a_note_is_reported_not_silently_dropped(tmp_path, monkeypatch,
                                                                 capsys):
    # Not the NOT SCAFFOLDED report — an update ref must never scaffold — but not
    # silence either: an adjudication with nowhere to land is a real finding.
    vault = tmp_path / "vault"
    (vault / "Creatures").mkdir(parents=True)
    _queue(monkeypatch,
           {"Accepted": [_sug("ns:upd/Creatures/ghost#abc123def456", "e-9",
                              etype="Creature")]},
           elements={"e-9": {"type": "creature", "relations": []}})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = capsys.readouterr().out
    assert list(vault.rglob("*.md")) == []
    assert "0 node(s) updated" in out
    assert "NOT SCAFFOLDED" not in out
    assert "1 update suggestion(s) skipped" in out


# ---------------------------------------------------------------------------
# The note's plain CREATE ref answers for the element, not for the update the
# note is waiting on. A terminal Accepted/Dismissed row at that ref used to run
# apply_state over a note holding a `pending_ref`, stamping a verdict the GM
# never gave to this push and stranding the claim.
# ---------------------------------------------------------------------------

CREATE_REF = "ns:Creatures/marsh-hag"


def test_create_ref_does_not_adjudicate_a_note_awaiting_an_upd_row(tmp_path, monkeypatch,
                                                                   capsys):
    # (a) Accepted create + still-Pending upd: the note stays pending on its ref.
    vault, p = _pending_push_vault(tmp_path)
    before = p.read_text(encoding="utf-8")
    _queue(monkeypatch,
           {"Accepted": [_sug(CREATE_REF, "e-77", etype="Creature")],
            "Pending": [_sug(REF_A, None, etype="Creature")]},
           elements={"e-77": {"type": "creature", "relations": []}})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    assert p.read_text(encoding="utf-8") == before
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "pending" and out["pending_ref"] == REF_A
    assert "0 node(s) updated" in capsys.readouterr().out


def test_upd_verdict_wins_over_the_create_ref_row(tmp_path, monkeypatch):
    # (b) Accepted create + Dismissed upd: the UPD row's verdict and review note
    # land, not the create row's accept.
    vault, p = _pending_push_vault(tmp_path)
    _queue(monkeypatch,
           {"Accepted": [_sug(CREATE_REF, "e-77", etype="Creature")],
            "Dismissed": [_sug(REF_A, None, etype="Creature", note="not canon")]},
           elements={"e-77": {"type": "creature", "relations": []}})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "dismissed"
    assert out["review_note"] == "not canon"
    assert out.get("pending_ref", "") == ""


def test_create_ref_row_does_not_overwrite_a_verdict_applied_this_run(tmp_path,
                                                                      monkeypatch):
    # (c) Accepted upd + Dismissed create. The Accepted queue is read first, so
    # the upd branch adjudicates (and, under --execute, rewrites) the note before
    # the create row is reached; re-reading the file would show the claim already
    # released and let the stale create row flip the accept to dismissed.
    vault, p = _pending_push_vault(tmp_path)
    _queue(monkeypatch,
           {"Accepted": [_sug(REF_A, "e-77", etype="Creature")],
            "Dismissed": [_sug(CREATE_REF, None, etype="Creature", note="dup")]},
           elements={"e-77": {"type": "creature", "relations": []}})
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "accepted"
    assert out["review_note"] == ""
    assert out.get("pending_ref", "") == ""


def test_deleted_create_ref_still_applies_to_a_note_awaiting_an_upd_row(tmp_path,
                                                                        monkeypatch):
    # Deletion stays authoritative: the element is gone, so no pending update can
    # ever land and the node must be flagged rather than held forever.
    vault, p = _pending_push_vault(tmp_path)
    _queue(monkeypatch,
           {"Accepted": [_sug(CREATE_REF, "e-77", etype="Creature")],
            "Pending": [_sug(REF_A, None, etype="Creature")]},
           elements={})                    # e-77 404s -> summary state "deleted"
    assert pull_canon.run(["w1", "--vault", str(vault), "--execute"]) == 0
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["review_state"] == "deleted"
    assert out["element_id"] is None


def test_reconcile_deletions_covers_heritage_notes(monkeypatch, tmp_path, capsys):
    # review: whats-new reports a deleted culture as GONE, so its write side
    # must be able to flag the heritage note too
    vault = _linked_vault(tmp_path, ("Alive", "el-live"))
    (vault / "Heritages").mkdir()
    nd = {"world_id": "w1", "external_ref": "ns:Heritages/Clans", "element_id": "el-gone",
          "element_kind": "Culture", "review_state": "accepted", "relationships": [],
          "languages": []}
    (vault / "Heritages/Clans.md").write_text(
        "---\ntype: heritage\n" + node.emit_node(nd) + "---\nBody\n", encoding="utf-8")
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", lambda w, t: {"el-live"})
    assert pull_canon.run(["w1", "--vault", str(vault), "--reconcile-deletions",
                           "--execute"]) == 0
    assert node.read_node((vault / "Heritages/Clans.md").read_text())["review_state"] == "deleted"


# ---------------------------------------------------------------------------
# #1019 — relationship lines reconcile against their rel/ suggestions
# ---------------------------------------------------------------------------

def _rel(pred, target, etype="Generic", state="pending", eid=None):
    return {"predicate": pred, "target": target, "event_type": etype,
            "event_id": eid, "review_state": state}


def _rel_vault(tmp_path, rels):
    vault = tmp_path / "ns"
    (vault / "Characters/NPCs").mkdir(parents=True)
    nd = {"world_id": "w1", "external_ref": "ns:Characters/NPCs/Bob", "element_id": "bob",
          "element_kind": "Person", "review_state": "accepted", "last_synced": "",
          "review_note": "", "determined": {}, "relationships": rels, "languages": []}
    p = vault / "Characters/NPCs/Bob.md"
    p.write_text("---\ntype: npc\n" + node.emit_node(nd) + "---\nBody\n", encoding="utf-8")
    return vault, p


def _row(state, eid=None, note=""):
    return {"state": state, "element_id": eid, "review_note": note,
            "determined": {}, "event_ids": {}}


def test_relationship_lines_follow_their_suggestions(monkeypatch, tmp_path):
    vault, p = _rel_vault(tmp_path, [
        _rel("knows", "[[Alice]]"), _rel("trusts", "[[Carol Day]]"),
        _rel("fears", "[[Dave]]"), _rel("hates", "[[Eve]]"),
        _rel("part_of", "[[Guild]]", etype="Parent")])
    live = {"ns:Characters/NPCs/Bob": _row("accepted", "bob"),
            "ns:rel/Characters/NPCs/Bob/knows/alice": _row("accepted", "ev-1"),
            "ns:rel/Characters/NPCs/Bob/trusts/carolday": _row("dismissed", None, "no thanks"),
            "ns:rel/Characters/NPCs/Bob/fears/dave": _row("pending")}
    _run_execute(monkeypatch, vault, live)
    rels = node.read_node(p.read_text(encoding="utf-8"))["relationships"]
    assert [r["review_state"] for r in rels] == [
        "accepted", "dismissed", "pending", "unsent", "pending"]
    assert rels[0]["event_id"] == "ev-1"
    assert rels[1]["review_note"] == "no thanks"


def test_nothing_is_unsent_when_a_queue_list_could_not_be_read(monkeypatch, tmp_path):
    vault, p = _rel_vault(tmp_path, [_rel("knows", "[[Alice]]")])
    live = pull_canon._Live({"ns:Characters/NPCs/Bob": _row("accepted", "bob")})
    live.complete = False
    _run_execute(monkeypatch, vault, live)
    rels = node.read_node(p.read_text(encoding="utf-8"))["relationships"]
    assert rels[0]["review_state"] == "pending"


def test_relationship_stamps_keep_the_file_mtime_and_a_dry_run_writes_nothing(
        monkeypatch, tmp_path):
    vault, p = _rel_vault(tmp_path, [_rel("knows", "[[Alice]]")])
    os.utime(p, (1_600_000_000, 1_600_000_000))
    before = p.read_text(encoding="utf-8")
    live = {"ns:Characters/NPCs/Bob": _row("accepted", "bob")}
    monkeypatch.setattr(pull_canon.client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(pull_canon, "_fetch_live", lambda w, t, *, verify=True: live)
    monkeypatch.setattr(pull_canon.pull, "live_element_ids", lambda w, t: {"bob"})
    pull_canon.run(["w1", "--vault", str(vault)])
    assert p.read_text(encoding="utf-8") == before
    pull_canon.run(["w1", "--vault", str(vault), "--execute"])
    assert node.read_node(p.read_text(encoding="utf-8"))["relationships"][0][
        "review_state"] == "unsent"
    assert os.path.getmtime(p) == 1_600_000_000


# --- #1019 review follow-ups -------------------------------------------------

def _rels_after(monkeypatch, tmp_path, rels, live):
    vault, p = _rel_vault(tmp_path, rels)
    live = dict({"ns:Characters/NPCs/Bob": _row("accepted", "bob")}, **live)
    _run_execute(monkeypatch, vault, live)
    return node.read_node(p.read_text(encoding="utf-8"))["relationships"], p


def test_a_line_is_matched_by_the_exact_ref_it_was_filed_under(monkeypatch, tmp_path):
    # the target was renamed after filing: the derived ref no longer fits
    line = dict(_rel("knows", "[[Alice Smith]]"), rel_ref="ns:rel/Characters/NPCs/Bob/knows/alice")
    rels, _ = _rels_after(monkeypatch, tmp_path, [line], {
        "ns:rel/Characters/NPCs/Bob/knows/alice": _row("accepted", "ev-7")})
    assert rels[0]["review_state"] == "accepted" and rels[0]["event_id"] == "ev-7"


def test_an_old_line_that_cannot_be_matched_stays_pending_beside_a_filed_row(
        monkeypatch, tmp_path):
    rels, _ = _rels_after(monkeypatch, tmp_path, [_rel("knows", "[[Alice Smith]]")], {
        "ns:rel/Characters/NPCs/Bob/knows/alice": _row("pending")})
    assert rels[0]["review_state"] == "pending"


def test_two_targets_that_share_a_bare_ref_do_not_share_a_verdict(monkeypatch, tmp_path):
    bare = "ns:rel/Characters/NPCs/Bob/haunts/woodlandghost"
    old = [_rel("haunts", "[[The Woodland Ghost]]"), _rel("haunts", "[[Woodland Ghost]]")]
    rels, _ = _rels_after(monkeypatch, tmp_path, old, {bare: _row("accepted", "ev-1")})
    assert [r["review_state"] for r in rels] == ["pending", "pending"]
    assert all(not r["event_id"] for r in rels)


def test_two_look_alike_targets_each_take_their_own_row(monkeypatch, tmp_path):
    a = "ns:rel/Characters/NPCs/Bob/haunts/woodlandghost"
    b = a + "~woodlandghost"
    old = [dict(_rel("haunts", "[[The Woodland Ghost]]"), rel_ref=a),
           dict(_rel("haunts", "[[Woodland Ghost]]"), rel_ref=b)]
    rels, _ = _rels_after(monkeypatch, tmp_path, old, {
        a: _row("accepted", "ev-1"), b: _row("dismissed", None, "dup")})
    assert [r["review_state"] for r in rels] == ["accepted", "dismissed"]
    assert rels[0]["event_id"] == "ev-1"


def test_a_stamp_only_write_keeps_crlf_and_leaves_no_temp_file(monkeypatch, tmp_path):
    vault, p = _rel_vault(tmp_path, [_rel("knows", "[[Alice]]")])
    raw = p.read_bytes().replace(b"\n", b"\r\n")
    p.write_bytes(raw)
    live = {"ns:Characters/NPCs/Bob": _row("accepted", "bob")}
    _run_execute(monkeypatch, vault, live)
    out = p.read_bytes()
    assert b"unsent" in out and b"\r\n" in out and b"\n" not in out.replace(b"\r\n", b"")
    assert not [f for f in os.listdir(p.parent) if f.endswith(".mobrpg-tmp")]


def test_fetch_live_follows_every_page_and_says_when_one_failed(monkeypatch):
    def pages(fail_page=None):
        def fake(method, path, *, token=None, query=None, **kw):
            assert path.endswith("/suggestion")
            if query["reviewState"] != "Accepted":
                return {"content": [], "page": {"totalPages": 1}}
            if query["page"] == fail_page:
                raise client.ApiError(500, "boom", path)
            rows = [[_sug("c:A", "el-a")], [_sug("c:B", "el-b")]][query["page"]]
            return {"content": rows, "page": {"totalPages": 2}}
        return fake
    monkeypatch.setattr(pull_canon.client, "_request", pages())
    live = pull_canon._fetch_live("w1", "tok", verify=False)
    assert {"c:A", "c:B"} <= set(live) and live.complete
    monkeypatch.setattr(pull_canon.client, "_request", pages(fail_page=1))
    assert pull_canon._fetch_live("w1", "tok", verify=False).complete is False


# --- #1031 review: pending notes, and a reinstated dismissal -----------------

def test_a_line_on_a_note_with_no_element_id_still_gets_its_verdict(monkeypatch, tmp_path):
    vault, p = _rel_vault(tmp_path, [_rel("knows", "[[Alice]]")])
    p.write_text(p.read_text(encoding="utf-8").replace('element_id: "bob"', "element_id: null"),
                 encoding="utf-8")
    assert node.read_node(p.read_text(encoding="utf-8"))["element_id"] is None
    live = {"ns:Characters/NPCs/Bob": _row("pending"),
            "ns:rel/Characters/NPCs/Bob/knows/alice": _row("dismissed", None, "not now")}
    _run_execute(monkeypatch, vault, live)
    out = node.read_node(p.read_text(encoding="utf-8"))
    assert out["relationships"][0]["review_state"] == "dismissed"
    assert out["relationships"][0]["review_note"] == "not now"


def test_a_dismissed_line_whose_suggestion_was_reinstated_and_accepted_is_accepted(
        monkeypatch, tmp_path):
    line = dict(_rel("knows", "[[Alice]]", state="dismissed"), review_note="no thanks")
    rels, _ = _rels_after(monkeypatch, tmp_path, [line], {
        "ns:rel/Characters/NPCs/Bob/knows/alice": _row("accepted", "ev-9")})
    assert rels[0]["review_state"] == "accepted" and rels[0]["event_id"] == "ev-9"
    assert not rels[0].get("review_note")


def test_a_dismissed_line_stays_dismissed_while_its_suggestion_is_dismissed(
        monkeypatch, tmp_path):
    line = dict(_rel("knows", "[[Alice]]", state="dismissed"), review_note="no thanks")
    rels, _ = _rels_after(monkeypatch, tmp_path, [line], {
        "ns:rel/Characters/NPCs/Bob/knows/alice": _row("dismissed", None, "no thanks")})
    assert rels[0]["review_state"] == "dismissed" and rels[0]["review_note"] == "no thanks"


def test_a_dismissed_line_whose_suggestion_was_reinstated_is_pending_again(monkeypatch, tmp_path):
    line = dict(_rel("knows", "[[Alice]]", state="dismissed"), review_note="no thanks")
    rels, _ = _rels_after(monkeypatch, tmp_path, [line], {
        "ns:rel/Characters/NPCs/Bob/knows/alice": _row("pending")})
    assert rels[0]["review_state"] == "pending" and not rels[0].get("review_note")
