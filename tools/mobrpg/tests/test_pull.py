import json

import pytest

from mobrpg import client
from mobrpg.commands import pull


def test_html_to_md_basic():
    assert pull.html_to_md("<p>Hello <strong>world</strong></p>") == "Hello **world**"
    assert pull.html_to_md(None) == ""


def test_role_from_event_name():
    assert pull.role_from_event_name("Holger, Leader of Security", "Holger") == "Leader of Security"
    assert pull.role_from_event_name("", "Holger") is None


def _fake_request_factory():
    lists = {
        "person": [{"id": "p1", "name": "Holger"}],
        "organization": [{"id": "o1", "name": "Station Security"}],
        "political": [], "landfeature": [], "item": [], "creature": [],
        "culture": [], "race": [], "event": [{"id": "e1", "name": "Holger, Leader"}],
        "organization/type": [], "political/type": [],
    }
    singles = {
        ("person", "p1"): {"id": "p1", "name": "Holger", "description": "<p>Guard</p>",
                            "notes": [], "relations": []},
        ("organization", "o1"): {"id": "o1", "name": "Station Security",
                                 "description": "", "notes": [], "relations": []},
        ("event", "e1"): {"id": "e1", "name": "Holger, Leader", "eventType": "Leadership",
                          "title": "Leader",
                          "relations": [{"type": "Link", "sourceId": "e1", "targetId": "p1"},
                                        {"type": "Link", "sourceId": "e1", "targetId": "o1"}]},
    }

    def fake(method, path, *, token=None, query=None, body=None):
        parts = path.strip("/").split("/")  # world/{w}/{kind...}/{id?}
        # /world/{w}/{kind}            -> list  (parts: world, w, kind[, sub])
        # /world/{w}/{kind}/{id}       -> single
        tail = parts[2:]
        # try single: last segment is an id present in singles
        for (kind, eid), val in singles.items():
            if tail == kind.split("/") + [eid]:
                return val
        kind = "/".join(tail)
        return {"content": lists.get(kind, [])}

    return fake


def test_extract_builds_relationship(monkeypatch):
    monkeypatch.setattr(client, "_request", _fake_request_factory())
    result = pull.extract("world-1", "tok")
    names = {e["name"] for e in result["entities"]}
    assert names == {"Holger", "Station Security"}
    holger = next(e for e in result["entities"] if e["name"] == "Holger")
    assert holger["body_md"] == "Guard"
    rels = holger["relationships"]
    assert any(r["target"] == "Station Security" and r["predicate"] == "leads" for r in rels)
    # write needs the ids to link the right note and stamp the edge (#254)
    lead = next(r for r in rels if r["predicate"] == "leads")
    assert lead["targetId"] == "o1" and lead["eventId"] == "e1"


def test_run_writes_json(monkeypatch, tmp_path):
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", _fake_request_factory())
    monkeypatch.setattr(client, "whoami", lambda token: {"id": "u1"})
    out = tmp_path / "extract.json"
    rc = pull.run(["world-1", "--out", str(out)])
    assert rc == 0
    data = json.loads(out.read_text())
    assert data["worldId"] == "world-1"
    assert len(data["entities"]) == 2


def _make_fake(lists=None, singles=None):
    """Generic version of _fake_request_factory, parameterized per-test."""
    lists = lists or {}
    singles = singles or {}

    def fake(method, path, *, token=None, query=None, body=None):
        parts = path.strip("/").split("/")  # world/{w}/{kind...}/{id?}
        tail = parts[2:]
        for (kind, eid), val in singles.items():
            if tail == kind.split("/") + [eid]:
                return val
        kind = "/".join(tail)
        return {"content": lists.get(kind, [])}

    return fake


def test_employ_event_refines_predicate_to_located_at(monkeypatch):
    lists = {
        "person": [{"id": "p1", "name": "Alice"}],
        "political": [{"id": "po1", "name": "City State"}],
        "organization": [{"id": "o1", "name": "Guild"}],
        "event": [{"id": "e1", "name": "Alice, Envoy"}, {"id": "e2", "name": "Alice, Member"}],
    }
    singles = {
        ("person", "p1"): {"id": "p1", "name": "Alice", "description": "",
                            "notes": [], "relations": []},
        ("political", "po1"): {"id": "po1", "name": "City State", "description": "",
                                "notes": [], "relations": []},
        ("organization", "o1"): {"id": "o1", "name": "Guild", "description": "",
                                  "notes": [], "relations": []},
        ("event", "e1"): {"id": "e1", "name": "Alice, Envoy", "eventType": "Employ",
                          "title": "Envoy",
                          "relations": [{"type": "Link", "sourceId": "e1", "targetId": "p1"},
                                        {"type": "Link", "sourceId": "e1", "targetId": "po1"}]},
        ("event", "e2"): {"id": "e2", "name": "Alice, Member", "eventType": "Membership",
                          "title": "Member",
                          "relations": [{"type": "Link", "sourceId": "e2", "targetId": "p1"},
                                        {"type": "Link", "sourceId": "e2", "targetId": "o1"}]},
    }
    monkeypatch.setattr(client, "_request", _make_fake(lists, singles))
    result = pull.extract("world-1", "tok")
    alice = next(e for e in result["entities"] if e["name"] == "Alice")
    rels = alice["relationships"]
    # Employ event + political object -> predicate refined to located_at
    assert any(r["target"] == "City State" and r["predicate"] == "located_at" for r in rels)
    # Non-Employ event keeps the eventType-mapped predicate (Membership -> member_of)
    assert any(r["target"] == "Guild" and r["predicate"] == "member_of" for r in rels)


def test_notes_split_by_hidden(monkeypatch):
    lists = {"person": [{"id": "p1", "name": "Bob"}]}
    singles = {
        ("person", "p1"): {"id": "p1", "name": "Bob", "description": "",
                            "notes": [{"note": "<p>public</p>", "hidden": False},
                                      {"note": "<p>secret</p>", "hidden": True}],
                            "relations": []},
    }
    monkeypatch.setattr(client, "_request", _make_fake(lists, singles))
    result = pull.extract("world-1", "tok")
    bob = next(e for e in result["entities"] if e["name"] == "Bob")
    assert bob["notes_public"] == ["public"]
    assert bob["notes_gm"] == ["secret"]


def test_attribute_edge_becomes_classifier(monkeypatch):
    lists = {
        "organization": [{"id": "o1", "name": "Guild"}],
        "organization/type": [{"id": "t1", "name": "Faction"}],
    }
    singles = {
        ("organization", "o1"): {"id": "o1", "name": "Guild", "description": "", "notes": [],
                                  "relations": [{"type": "Attribute", "sourceId": "t1",
                                                 "targetId": "o1"}]},
    }
    monkeypatch.setattr(client, "_request", _make_fake(lists, singles))
    result = pull.extract("world-1", "tok")
    guild = next(e for e in result["entities"] if e["name"] == "Guild")
    assert {"kind": "organization/type", "name": "Faction"} in guild["classifiers"]


def test_landfeature_types_become_classifiers(monkeypatch):
    lists = {"landfeature": [{"id": "lf1", "name": "Terra"}]}
    singles = {
        ("landfeature", "lf1"): {"id": "lf1", "name": "Terra", "description": "", "notes": [],
                                  "relations": [], "landFeatureTypes": ["Planet"]},
    }
    monkeypatch.setattr(client, "_request", _make_fake(lists, singles))
    result = pull.extract("world-1", "tok")
    terra = next(e for e in result["entities"] if e["name"] == "Terra")
    assert {"kind": "landfeature/subType", "name": "Planet"} in terra["classifiers"]


def test_role_from_event_name_comma_fallback():
    assert pull.role_from_event_name("Zeb, Envoy of X", "Nobody") == "Envoy of X"


def test_extract_emits_classifier_types_section(monkeypatch):
    lists = {
        "creature/type": [{"id": "ct1", "name": "Thideian Furry Lamprey"},
                          {"id": "ct2", "name": "Chitinoteuthis"}],
        "organization/type": [{"id": "ot1", "name": "Guild"}],
        "political/type": [{"id": "pt1", "name": "Town"}, {"id": "pt2", "name": "City"}],
    }
    monkeypatch.setattr(client, "_request", _make_fake(lists, {}))
    result = pull.extract("world-1", "tok")
    types = result["types"]
    assert {t["name"] for t in types["creature/type"]} == {"Thideian Furry Lamprey", "Chitinoteuthis"}
    assert types["organization/type"] == [{"id": "ot1", "name": "Guild"}]
    assert {t["name"] for t in types["political/type"]} == {"Town", "City"}
    # each entry is a bare {id, name} record
    assert types["creature/type"][0] == {"id": "ct1", "name": "Thideian Furry Lamprey"}


def test_extract_types_section_handles_empty_or_missing(monkeypatch):
    # no /type endpoints return anything -> section present, all keys empty lists
    monkeypatch.setattr(client, "_request", _make_fake({}, {}))
    result = pull.extract("world-1", "tok")
    assert result["types"] == {"creature/type": [], "organization/type": [], "political/type": []}


def test_extract_types_section_survives_non_json_endpoint(monkeypatch):
    def fake(method, path, *, token=None, query=None, body=None):
        if path.endswith("/creature/type"):
            raise ValueError("not JSON")  # some /type endpoints 404 / return non-JSON
        if path.endswith("/political/type"):
            return {"content": [{"id": "pt1", "name": "Town"}]}
        return {"content": []}

    monkeypatch.setattr(client, "_request", fake)
    result = pull.extract("world-1", "tok")
    assert result["types"]["creature/type"] == []
    assert result["types"]["political/type"] == [{"id": "pt1", "name": "Town"}]


def test_run_reports_api_error_and_writes_nothing(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")

    def raise_api_error(token):
        raise client.ApiError(401, "bad token", "/user/me")

    monkeypatch.setattr(client, "whoami", raise_api_error)
    out = tmp_path / "x.json"
    rc = pull.run(["world-1", "--out", str(out)])
    assert rc == 1
    captured = capsys.readouterr()
    assert "ERROR" in captured.err
    assert not out.exists()


def test_api_error_aborts_instead_of_writing_a_blank_extract(monkeypatch, tmp_path):
    # A swallowed ApiError used to yield {} and write an entity with empty
    # description/notes/classifiers — a successful-looking, corrupted extract.
    def fake(method, path, *, token=None, body=None, query=None):
        if path.endswith("/person") or "/person?" in path:
            return {"content": [{"id": "p1", "name": "Vela"}], "page": {"totalPages": 1}}
        if "/person/p1" in path:
            raise client.ApiError(500, "boom", path)
        return {"content": [], "page": {"totalPages": 1}}

    monkeypatch.setattr(client, "_request", fake)
    with pytest.raises(client.ApiError):
        pull.extract("w1", "tok")


def test_list_all_follows_total_pages(monkeypatch):
    pages = {0: {"content": [{"id": "a"}], "page": {"totalPages": 2}},
             1: {"content": [{"id": "b"}], "page": {"totalPages": 2}}}

    def fake(method, path, *, token=None, body=None, query=None):
        return pages[query["page"]]

    monkeypatch.setattr(client, "_request", fake)
    assert [r["id"] for r in pull._list_all("w1", "person", "tok")] == ["a", "b"]


def test_list_all_tolerates_empty_body_only(monkeypatch):
    def empty(method, path, *, token=None, body=None, query=None):
        raise ValueError("no json")

    monkeypatch.setattr(client, "_request", empty)
    assert pull._list_all("w1", "race", "tok") == []

    def boom(method, path, *, token=None, body=None, query=None):
        raise client.ApiError(503, "down", path)

    monkeypatch.setattr(client, "_request", boom)
    with pytest.raises(client.ApiError):
        pull._list_all("w1", "person", "tok")


def test_creature_type_classifier_is_resolved_not_dropped(monkeypatch):
    # creature/type was traversed for the `types` section but never indexed, so
    # a creature's Attribute relation to its type could not be resolved and the
    # classifier vanished from the extract.
    def fake(method, path, *, token=None, body=None, query=None):
        if path.endswith("/creature/type"):
            return {"content": [{"id": "ct1", "name": "Voidwhale"}],
                    "page": {"totalPages": 1}}
        if path.endswith("/creature"):
            return {"content": [{"id": "c1", "name": "Old Grey"}],
                    "page": {"totalPages": 1}}
        if path.endswith("/creature/c1"):
            return {"id": "c1", "name": "Old Grey", "description": "<p>big</p>",
                    "relations": [{"type": "Attribute", "sourceId": "c1",
                                   "targetId": "ct1"}]}
        return {"content": [], "page": {"totalPages": 1}}

    monkeypatch.setattr(client, "_request", fake)
    out = pull.extract("w1", "tok")
    creature = next(e for e in out["entities"] if e["id"] == "c1")
    assert {"kind": "creature/type", "name": "Voidwhale"} in creature["classifiers"]
    # and the type element itself is not emitted as an entity
    assert all(e["id"] != "ct1" for e in out["entities"])


# ---- #358: direct relations and every event end ----------------------------

def _world_with_relations(rows_by_element, lists, singles):
    """_make_fake plus each element's /relation list (rows_by_element[eid])."""
    base = _make_fake(lists, singles)

    def fake(method, path, *, token=None, query=None, body=None):
        tail = path.strip("/").split("/")[2:]
        if len(tail) == 3 and tail[2] == "relation":
            return {"content": rows_by_element.get(tail[1], []), "last": True}
        return base(method, path, token=token, query=query, body=body)

    return fake


def _el(eid, name):
    return {"id": eid, "name": name, "description": "", "notes": [], "relations": []}


def test_extract_reads_direct_relations(monkeypatch):
    lists = {
        "political": [{"id": "sec", "name": "Sector 7-E"}, {"id": "stn", "name": "Aethel"}],
        "landfeature": [{"id": "sys", "name": "Opri System"}],
        "organization": [{"id": "fl", "name": "Fleet"}, {"id": "bu", "name": "Safety Bureau"}],
        "person": [{"id": "ma", "name": "Mara"}, {"id": "jo", "name": "Jon"},
                   {"id": "ki", "name": "Kit"}],
        "culture": [{"id": "cu", "name": "Spacers"}],
    }
    singles = {(k, it["id"]): _el(it["id"], it["name"]) for k, v in lists.items() for it in v}
    link = lambda rid, s, d, t="Link": {"id": rid, "type": t, "sourceId": s, "targetId": d}
    rows = [
        link("r1", "sec", "sys"),            # place holds place
        link("r2", "sec", "stn"),
        link("r3", "stn", "bu"),             # place holds an organisation
        link("r4", "fl", "bu"),              # organisation holds organisation
        link("r5", "stn", "ma"),             # place holds a person
        link("r6", "cu", "ma"),              # culture holds a person
        link("r7", "ma", "ki", "Parent"),    # Mara is Kit's parent...
        link("r8", "ki", "ma", "Child"),     # ...and the backend's reciprocal row
        link("r9", "ma", "jo", "Spouse"),
        link("r10", "jo", "ma", "Spouse"),   # the spouse row from Jon's side
        {"id": "a1", "type": "Attribute", "sourceId": "x", "targetId": "stn"},
    ]
    # each row is listed by both of its ends, as /relation answers
    by = {}
    for r in rows:
        for end in (r["sourceId"], r["targetId"]):
            by.setdefault(end, []).append(r)
    monkeypatch.setattr(client, "_request", _world_with_relations(by, lists, singles))
    result = pull.extract("w", "tok")
    edges = {(e["name"], r["predicate"], r["target"]) for e in result["entities"]
             for r in e["relationships"]}
    assert edges == {
        ("Opri System", "part_of", "Sector 7-E"),
        ("Aethel", "part_of", "Sector 7-E"),
        ("Safety Bureau", "located_at", "Aethel"),
        ("Safety Bureau", "part_of", "Fleet"),
        ("Mara", "located_at", "Aethel"),
        ("Mara", "part_of", "Spacers"),
        ("Mara", "parent_of", "Kit"),
        ("Jon", "spouse_of", "Mara"),        # one spouse edge, not two
    }
    opri = next(e for e in result["entities"] if e["name"] == "Opri System")
    edge = opri["relationships"][0]
    assert (edge["targetId"], edge["targetKind"], edge["eventType"], edge["eventId"]) == \
        ("sec", "political", "Link", "r1")
    assert result["relations"]["Link"] == {"read": 6, "kept": 6}
    assert result["relations"]["Parent"] == {"read": 1, "kept": 1}
    assert result["relations"]["Child"] == {"read": 1, "kept": 0}
    assert result["relations"]["Spouse"] == {"read": 2, "kept": 1}


def test_extract_relation_read_failure_raises(monkeypatch):
    lists = {"person": [{"id": "p1", "name": "Bob"}]}
    singles = {("person", "p1"): _el("p1", "Bob")}
    base = _make_fake(lists, singles)

    def fake(method, path, **kw):
        if path.endswith("/relation"):
            raise client.ApiError(500, "boom", path)
        return base(method, path, **kw)

    monkeypatch.setattr(client, "_request", fake)
    with pytest.raises(client.ApiError):
        pull.extract("w", "tok")


def test_event_with_three_ends_links_the_subject_to_each(monkeypatch):
    lists = {"person": [{"id": "p1", "name": "Swithin"}],
             "organization": [{"id": "o1", "name": "Jonker Logistics"},
                              {"id": "o2", "name": "Jonker Security"}],
             "event": [{"id": "e1", "name": "Swithin, Leader of Jonker Logistics"},
                       {"id": "e2", "name": "Lonely"}]}
    singles = {("person", "p1"): _el("p1", "Swithin"),
               ("organization", "o1"): _el("o1", "Jonker Logistics"),
               ("organization", "o2"): _el("o2", "Jonker Security"),
               ("event", "e1"): {"id": "e1", "name": "Swithin, Leader of Jonker Logistics",
                                 "eventType": "Leadership", "relations": [
                                     {"type": "Link", "sourceId": "e1", "targetId": "o1"},
                                     {"type": "Link", "sourceId": "e1", "targetId": "p1"},
                                     {"type": "Link", "sourceId": "e1", "targetId": "o2"}]},
               ("event", "e2"): {"id": "e2", "name": "Lonely", "eventType": "Generic",
                                 "relations": [{"type": "Link", "sourceId": "e2",
                                                "targetId": "p1"}]}}
    monkeypatch.setattr(client, "_request", _make_fake(lists, singles))
    result = pull.extract("w", "tok")
    sw = next(e for e in result["entities"] if e["name"] == "Swithin")
    assert sorted((r["predicate"], r["target"]) for r in sw["relationships"]) == [
        ("leads", "Jonker Logistics"), ("leads", "Jonker Security")]
    ev = next(e for e in result["events"] if e["id"] == "e1")
    assert ev["objects"] == ["Jonker Logistics", "Jonker Security"]
    assert result["relations"]["Event"] == {"read": 2, "kept": 2, "no_edge": 1, "unmapped": []}


def test_run_prints_relations_read_and_kept(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", _fake_request_factory())
    monkeypatch.setattr(client, "whoami", lambda token: {"id": "u1"})
    assert pull.run(["world-1", "--out", str(tmp_path / "x.json")]) == 0
    assert "relations Event: 1 read, 1 kept" in capsys.readouterr().out


def test_generic_event_takes_its_verb_from_the_name(monkeypatch):
    lists = {"person": [{"id": "p1", "name": "Agata"}, {"id": "p2", "name": "Harsha"}],
             "event": [{"id": "e1", "name": "Agata, knows Harsha"},
                       {"id": "e2", "name": "Agata, Harsha"}]}
    ev = lambda eid, name: {"id": eid, "name": name, "eventType": "Generic", "relations": [
        {"type": "Link", "sourceId": eid, "targetId": "p1"},
        {"type": "Link", "sourceId": eid, "targetId": "p2"}]}
    singles = {("person", "p1"): _el("p1", "Agata"), ("person", "p2"): _el("p2", "Harsha"),
               ("event", "e1"): ev("e1", "Agata, knows Harsha"),
               ("event", "e2"): ev("e2", "Agata, Harsha")}
    monkeypatch.setattr(client, "_request", _make_fake(lists, singles))
    result = pull.extract("w", "tok")
    agata = next(e for e in result["entities"] if e["name"] == "Agata")
    # the verb, never the off-vocabulary associated_with; and no "knows Harsha" role
    assert [(r["predicate"], r["target"], r["role"]) for r in agata["relationships"]] == [
        ("knows", "Harsha", None)]
    assert result["relations"]["Event"]["unmapped"] == ["Agata, Harsha"]


def test_generic_event_subject_is_the_end_its_name_opens_with(monkeypatch):
    # The Guild (not the person) is the subject, and Harsha's link comes first.
    lists = {"person": [{"id": "p1", "name": "Harsha"}, {"id": "p2", "name": "Ada"},
                        {"id": "p3", "name": "Ada Marsh"}],
             "organization": [{"id": "o1", "name": "The Guild"}],
             "event": [{"id": "e1"}, {"id": "e2"}, {"id": "e3"}]}
    ev = lambda eid, name, ends: {"id": eid, "name": name, "eventType": "Generic",
                                  "relations": [{"type": "Link", "sourceId": eid,
                                                 "targetId": t} for t in ends]}
    singles = {("person", "p1"): _el("p1", "Harsha"), ("person", "p2"): _el("p2", "Ada"),
               ("person", "p3"): _el("p3", "Ada Marsh"),
               ("organization", "o1"): _el("o1", "The Guild"),
               ("event", "e1"): ev("e1", "The Guild, knows Harsha", ["p1", "o1"]),
               ("event", "e2"): ev("e2", "Ada Marsh, rival_of Ada", ["p2", "p3"]),
               ("event", "e3"): ev("e3", "Someone, knows Harsha", ["p1", "o1"])}
    monkeypatch.setattr(client, "_request", _make_fake(lists, singles))
    result = pull.extract("w", "tok")
    edges = {(e["name"], r["predicate"], r["target"]) for e in result["entities"]
             for r in e["relationships"]}
    assert edges == {("The Guild", "knows", "Harsha"), ("Ada Marsh", "rival_of", "Ada")}
    assert result["relations"]["Event"]["unmapped"] == ["Someone, knows Harsha"]


def test_generic_event_subject_tie_and_c1_names(monkeypatch):
    # Two ends tying for the name: reported, not guessed by relation order.
    # A cp1252 byte stored as C1 matches the entity name it was fixed in.
    lists = {"person": [{"id": "a1", "name": "Alex"}, {"id": "a2", "name": "Alex"},
                        {"id": "o1", "name": "O\x92Neil"}, {"id": "h1", "name": "Harsha"}],
             "event": [{"id": "e1"}, {"id": "e2"}]}
    ev = lambda eid, name, ends: {"id": eid, "name": name, "eventType": "Generic",
                                  "relations": [{"type": "Link", "sourceId": eid,
                                                 "targetId": t} for t in ends]}
    singles = {("person", "a1"): _el("a1", "Alex"), ("person", "a2"): _el("a2", "Alex"),
               ("person", "o1"): _el("o1", "O\x92Neil"), ("person", "h1"): _el("h1", "Harsha"),
               ("event", "e1"): ev("e1", "Alex, knows Alex", ["a2", "a1"]),
               ("event", "e2"): ev("e2", "O\x92Neil, knows Harsha", ["h1", "o1"])}
    monkeypatch.setattr(client, "_request", _make_fake(lists, singles))
    result = pull.extract("w", "tok")
    edges = {(e["name"], r["predicate"], r["target"]) for e in result["entities"]
             for r in e["relationships"]}
    assert edges == {("O\u2019Neil", "knows", "Harsha")}
    assert result["relations"]["Event"]["unmapped"] == ["Alex, knows Alex"]
    assert {e["name"] for e in result["events"]} >= {"O\x92Neil, knows Harsha"}


def test_parent_row_wins_over_its_child_reciprocal(monkeypatch):
    lists = {"person": [{"id": "ma", "name": "Mara"}, {"id": "ki", "name": "Kit"}]}
    singles = {("person", "ma"): _el("ma", "Mara"), ("person", "ki"): _el("ki", "Kit")}
    child = {"id": "c1", "type": "Child", "sourceId": "ki", "targetId": "ma"}
    parent = {"id": "p1", "type": "Parent", "sourceId": "ma", "targetId": "ki"}
    by = {"ma": [child, parent], "ki": [child, parent]}     # Child read first
    monkeypatch.setattr(client, "_request", _world_with_relations(by, lists, singles))
    mara = next(e for e in pull.extract("w", "tok")["entities"] if e["name"] == "Mara")
    assert [(r["predicate"], r["target"], r["eventType"], r["eventId"])
            for r in mara["relationships"]] == [("parent_of", "Kit", "Parent", "p1")]
