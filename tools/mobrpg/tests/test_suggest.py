import os

import pytest

from mobrpg.commands import suggest


def _vault(tmp_path):
    def w(rel, fm, body="Body text."):
        p = tmp_path / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(f"---\n{fm}\n---\n{body}\n", encoding="utf-8")
    w("Characters/NPCs/Imogen_Bellamy.md",
      'type: npc\ntags:\n  - chapter-1\naliases:\n  - "Bells"\n  - Agent Bellamy\n'
      'occupation: "Order Field Agent, Linguist"\ngender: Female\n'
      'relationships:\n  - target: "[[Dr_Erasmus_Hume]]"\n    type: imprisoned_by\n'
      '    description: "Held captive"\n  - target: "[[Nathaniel_Rooke]]"\n    type: friend_of')
    w("Locations/British_Museum.md", 'type: location\ntags:\n  - chapter-1\nlocation_type: "Museum"')
    w("Items & Artifacts/Liber_Ivonis.md", 'type: item\ntags:\n  - chapter-2\n')
    return str(tmp_path)


def test_collect_entities_parses_and_filters(tmp_path):
    v = _vault(tmp_path)
    ents = suggest.collect_entities(v, chapter="chapter-1")
    names = {e["name"] for e in ents}
    assert names == {"Imogen Bellamy", "British Museum"}   # chapter-2 item excluded
    im = next(e for e in ents if e["name"] == "Imogen Bellamy")
    assert im["kind"] == "npc"
    assert im["aliases"] == ["Bells", "Agent Bellamy"]
    assert im["occupation"].startswith("Order Field Agent")
    assert im["gender"] == "Female"
    assert im["description"] == "Body text."   # raw markdown (#150), not HTML
    assert im["relationships"] == [
        {"target": "Dr_Erasmus_Hume", "predicate": "imprisoned_by", "desc": "Held captive"},
        {"target": "Nathaniel_Rooke", "predicate": "friend_of", "desc": ""}]


def test_collect_entities_kind_and_only(tmp_path):
    v = _vault(tmp_path)
    assert {e["name"] for e in suggest.collect_entities(v, kind="location")} == {"British Museum"}
    assert {e["name"] for e in suggest.collect_entities(v, only="imogen")} == {"Imogen Bellamy"}


def test_item_builders():
    c = suggest._create("e1", "Dr X", {"type": "Person", "languages": [], "equipment": []},
                        description="<p>hi</p>", altNames=["Doc"], external_ref="canticle:x")
    assert c["ref"] == "e1" and c["operation"] == "CreateElement"
    assert c["payload"]["operation"] == "CreateElement" and c["payload"]["name"] == "Dr X"
    assert c["payload"]["data"]["type"] == "Person" and c["externalRef"] == "canticle:x"
    r = suggest._relation("Attribute", "suggestion:t1", "suggestion:e1", ["t1", "e1"])
    assert r["operation"] == "AddRelation" and "ref" not in r
    assert r["payload"] == {"operation": "AddRelation", "sourceRef": "suggestion:t1",
                            "targetRef": "suggestion:e1", "type": "Attribute"}
    assert r["dependsOn"] == ["t1", "e1"]


def test_resolve_classifier_and_lookup():
    assert suggest.resolve_classifier({"mobrpgId": "abc", "status": "proposed"}) == ("bound", "abc")
    assert suggest.resolve_classifier({"status": "drop", "name": "X"}) == ("drop", None)
    assert suggest.resolve_classifier({"name": "Servant"}) == ("create", "Servant")
    assert suggest.resolve_classifier(None) == ("drop", None)
    # an unresolved near-duplicate (map status "review") is skipped, never minted
    assert suggest.resolve_classifier(
        {"status": "review", "name": "Occultists", "nearExisting": "occultist"}) == ("drop", None)
    # ...but once the GM confirms it as genuinely new, it is created
    assert suggest.resolve_classifier(
        {"status": "confirmed", "name": "Occultists"}) == ("create", "Occultists")
    section = {"Priest": {"mobrpgId": "p1"}, "male": {"name": "Male"}}
    assert suggest._lookup(section, "Priest, cultist") == {"mobrpgId": "p1"}   # first token
    assert suggest._lookup(section, "Male") == {"name": "Male"}                # case-tolerant
    assert suggest._lookup(section, "Unknown") is None


def _map():
    return {
        "vaultNamespace": "canticle",
        "kinds": {"npc": "person", "pc": "person", "location": "political",
                  "faction": "organization", "item": "item", "creature": "creature"},
        "locationRouting": {
            "Museum": {"target": "political", "politicalType": "Museum", "mobrpgId": None, "status": "new"},
            "River": {"target": "landfeature", "landFeatureType": "River", "mobrpgId": None, "status": "new"}},
        "classifiers": {"profession": {}, "organizationType": {}, "creatureType": {}, "sex": {}},
        "relationshipTypes": {},
    }


def _empty_live():
    """A live-world page with nothing on it (for the #179 preflight GETs)."""
    return {"content": [], "page": {"totalPages": 1}}


def test_element_spec_routing():
    mp = _map()
    person = {"kind": "npc", "location_type": None}
    assert suggest.element_spec(person, mp)[0] == "person"
    assert suggest.element_spec(person, mp)[1] == {"type": "Person", "languages": [], "equipment": []}
    built = {"kind": "location", "location_type": "Museum"}
    assert suggest.element_spec(built, mp)[:2] == ("political", {"type": "Political", "titles": []})
    natural = {"kind": "location", "location_type": "River"}
    ek, data, route = suggest.element_spec(natural, mp)
    assert ek == "landfeature" and data == {"type": "LandFeature", "landFeatureTypes": ["River"]}


def test_element_items(tmp_path):
    mp = _map()
    ent = {"path": str(tmp_path / "Locations/British_Museum.md"), "kind": "location",
           "name": "British Museum", "aliases": ["BM"], "description": "<p>hi</p>",
           "location_type": "Museum"}
    items = suggest.element_items(ent, mp, "e1", str(tmp_path), "canticle")
    assert len(items) == 1
    assert items[0]["ref"] == "e1"
    assert items[0]["payload"]["data"]["type"] == "Political"
    assert items[0]["externalRef"] == "canticle:Locations/British_Museum"
    assert items[0]["payload"]["altNames"] == ["BM"]


def test_create_description_is_markdown_with_type(tmp_path):
    # #150: a create's description is sent as native Markdown (with an explicit
    # descriptionType), not lossy-converted HTML. Built from the same _vault
    # fixture + collect_entities/element_items pipeline test_element_items uses.
    v = _vault(tmp_path)
    mp = _map()
    ents = suggest.collect_entities(v, only="imogen")
    im = ents[0]
    items = suggest.element_items(im, mp, "e1", v, "canticle")
    assert items[0]["payload"]["descriptionType"] == "Markdown"
    assert "<p>" not in items[0]["payload"]["description"]


def test_classifier_items_profession_bound_and_create():
    mp = _map()
    mp["classifiers"]["profession"] = {
        "Priest": {"mobrpgId": "prof-real", "status": "proposed", "name": "Priest"},
        "Housemaid": {"name": "Servant", "status": "proposed"}}
    ent = {"kind": "npc", "occupation": "Priest, cultist", "location_type": None}
    items, unmapped = suggest.classifier_items(ent, mp, "e1", "race-h", "e1")
    edges = [i for i in items if i["operation"] == "AddRelation"]
    # bound profession -> edge sourceRef is the REAL id, no Type create for it
    assert any(e["payload"]["sourceRef"] == "prof-real"
               and e["payload"]["targetRef"] == "suggestion:e1"
               and e["payload"]["type"] == "Attribute" for e in edges)

    ent2 = {"kind": "npc", "occupation": "Housemaid", "location_type": None}
    items2, _ = suggest.classifier_items(ent2, mp, "e1", "race-h", "e1")
    creates = [i for i in items2 if i["operation"] == "CreateElement"]
    assert any(c["payload"]["name"] == "Servant"
               and c["payload"]["data"]["type"] == "Profession" for c in creates)
    # edge points from the new Type's suggestion ref to the person
    tref = next(c["ref"] for c in creates if c["payload"]["name"] == "Servant")
    assert any(e["payload"]["sourceRef"] == f"suggestion:{tref}"
               and e["payload"]["targetRef"] == "suggestion:e1" for e in items2
               if e["operation"] == "AddRelation")


def test_classifier_items_political_type():
    mp = _map()
    ent = {"kind": "location", "location_type": "Museum"}
    items, _ = suggest.classifier_items(ent, mp, "e1", "race-h", "e1")
    creates = [i for i in items if i["operation"] == "CreateElement"]
    assert any(c["payload"]["data"]["type"] == "PoliticalType"
               and c["payload"]["name"] == "Museum" for c in creates)


def test_classifier_items_landfeature_has_no_edge():
    mp = _map()
    ent = {"kind": "location", "location_type": "River"}
    items, _ = suggest.classifier_items(ent, mp, "e1", "race-h", "e1")
    assert items == []   # subtype is inline on the element; no Type edge


def test_person_race_and_sex_edges():
    mp = _map()
    mp["classifiers"]["sex"] = {"female": {"name": "Female", "status": "new"}}
    ent = {"kind": "npc", "occupation": None, "gender": "Female", "location_type": None}
    items, _ = suggest.classifier_items(ent, mp, "e1", "race-human", "e1")
    edges = [i for i in items if i["operation"] == "AddRelation"]
    creates = [i for i in items if i["operation"] == "CreateElement"]
    # Race attached to person using the real race id
    assert any(e["payload"]["sourceRef"] == "race-human"
               and e["payload"]["targetRef"] == "suggestion:e1" for e in edges)
    # Sex element created
    sref = next(c["ref"] for c in creates if c["payload"]["data"]["type"] == "Sex")
    assert next(c for c in creates if c["ref"] == sref)["payload"]["name"] == "Female"
    # Race -> Sex (scoping, real race id as source) and Sex -> Person
    assert any(e["payload"]["sourceRef"] == "race-human"
               and e["payload"]["targetRef"] == f"suggestion:{sref}" for e in edges)
    assert any(e["payload"]["sourceRef"] == f"suggestion:{sref}"
               and e["payload"]["targetRef"] == "suggestion:e1" for e in edges)


def test_person_without_race_id_skips_race_and_sex():
    mp = _map()
    mp["classifiers"]["sex"] = {"female": {"name": "Female"}}
    ent = {"kind": "npc", "occupation": None, "gender": "Female", "location_type": None}
    items, reports = suggest.classifier_items(ent, mp, "e1", None, "e1")
    assert items == []           # no race id → cannot scope Sex → emit neither
    assert any("race" in r.lower() for r in reports)


def _index():
    """(ent_id_by_key, linked) exactly as node_index would yield — built as
    literals so these relationship_items unit tests don't depend on any id source
    (the sidecar crosswalk is retired; nodes are the only source)."""
    idx = {suggest._key("Dr Erasmus Hume"): "hume-id",
           suggest._key("Nathaniel Rooke"): "rooke-id"}
    linked = {(suggest._key("Imogen Bellamy"), "friend_of", suggest._key("Nathaniel Rooke"))}
    return idx, linked


def test_relationship_items(tmp_path):
    mp = _map()
    mp["relationshipTypes"] = {"imprisoned_by": "Generic"}
    idx, linked = _index()
    ent = {"path": str(tmp_path / "Characters/NPCs/Imogen_Bellamy.md"), "name": "Imogen Bellamy",
           "relationships": [
               {"target": "Dr_Erasmus_Hume", "predicate": "imprisoned_by", "desc": "held"},
               {"target": "Nathaniel_Rooke", "predicate": "friend_of", "desc": ""},   # already linked -> skip
               {"target": "Unknown_Person", "predicate": "knows", "desc": ""}]}       # unresolvable -> skip
    items, skipped = suggest.relationship_items(ent, mp, "e1", idx, linked,
                                                str(tmp_path), "canticle", "e1")
    events = [i for i in items if i["operation"] == "CreateElement"]
    assert len(events) == 1
    ev = events[0]
    assert ev["payload"]["data"] == {"type": "Event", "eventType": "Generic"}
    assert ev["externalRef"].startswith("canticle:rel/")
    links = [i for i in items if i["operation"] == "AddRelation"]
    assert {l["payload"]["targetRef"] for l in links} == {"suggestion:e1", "hume-id"}
    assert all(l["payload"]["type"] == "Link" for l in links)
    assert any("Nathaniel" in s for s in skipped) and any("Unknown" in s for s in skipped)


def test_node_index_resolves_targets_from_mobrpg_nodes(tmp_path):
    from mobrpg import node
    (tmp_path / "Locations").mkdir(parents=True)
    sysn = {"world_id": "", "external_ref": "space_game:Locations/Eris System",
            "element_id": "eris-id", "element_kind": "LandFeature",
            "review_state": "accepted", "relationships": [], "languages": []}
    (tmp_path / "Locations/Eris System.md").write_text(
        "---\ntype: location\n" + node.emit_node(sysn) + "---\nBody\n", encoding="utf-8")
    body = {"world_id": "", "external_ref": "space_game:Locations/Eris II",
            "element_id": "eris2-id", "element_kind": "LandFeature", "review_state": "accepted",
            "relationships": [{"predicate": "part_of", "target": "[[Eris System]]",
                               "event_id": "ev9", "review_state": "accepted"}],
            "languages": []}
    (tmp_path / "Locations/Eris II.md").write_text(
        "---\ntype: location\n" + node.emit_node(body) + "---\nBody\n", encoding="utf-8")
    idx, linked, _ = suggest.node_index(str(tmp_path))
    assert idx[suggest._key("Eris System")] == "eris-id"
    assert idx[suggest._key("Eris II")] == "eris2-id"
    # a node relationship already carrying an event_id is treated as already-linked
    assert suggest._edge_linked(linked, set(), "Eris II", "part_of", "[[Eris System]]")[0]


def test_relationship_items_structural_predicate_is_a_direct_relation(tmp_path):
    # part_of is spatial hierarchy, not a reified event: it must emit a direct
    # WorldElementRelation, NOT an Event(eventType=...). And it emits container-
    # first: "X part_of Y" means Y is the dominant/containing element, so the
    # edge is (Y -> X), not (X -> Y).
    mp = _map()
    idx, linked = _index()
    ent = {"path": str(tmp_path / "Locations/Body.md"), "name": "Imogen Bellamy",
           "relationships": [{"target": "Dr_Erasmus_Hume", "predicate": "part_of", "desc": ""}]}
    items, skipped = suggest.relationship_items(ent, mp, "e1", idx, linked,
                                                str(tmp_path), "canticle", "e1")
    assert not any(i["operation"] == "CreateElement" for i in items)   # no reified Event
    rels = [i for i in items if i["operation"] == "AddRelation"]
    assert len(rels) == 1
    assert rels[0]["payload"]["type"] == "Link"                        # part_of -> Link
    assert rels[0]["payload"]["sourceRef"] == "hume-id"               # container is the source
    assert rels[0]["payload"]["targetRef"] == "suggestion:e1"         # entity is the target


def test_relationship_items_reverses_spatial_containment(tmp_path):
    # Subordinate-first predicates (part_of/located_at/headquartered_at) emit
    # container-first Link edges so a push matches mobRPG's convention and never
    # lands a reversed edge.
    mp = _map()
    idx = {suggest._key("Eris System"): "sys-id", suggest._key("The Main Line"): "line-id"}
    ent = {"path": str(tmp_path / "Locations/Eris II.md"), "name": "Eris II",
           "relationships": [
               {"target": "Eris_System", "predicate": "part_of", "desc": ""},
               {"target": "The_Main_Line", "predicate": "located_at", "desc": ""}]}
    items, _ = suggest.relationship_items(ent, mp, "e1", idx, set(),
                                          str(tmp_path), "space_game", "e1")
    rels = [i for i in items if i["operation"] == "AddRelation"]
    assert rels and all(r["payload"]["type"] == "Link" for r in rels)
    pairs = {(r["payload"]["sourceRef"], r["payload"]["targetRef"]) for r in rels}
    assert ("sys-id", "suggestion:e1") in pairs      # Eris System (container) -> Eris II
    assert ("line-id", "suggestion:e1") in pairs     # The Main Line (container) -> Eris II


def test_reversed_predicates_are_the_asymmetric_spatial_links():
    from mobrpg.commands import map_cmd
    assert map_cmd.REVERSED_PREDICATES == {"part_of", "located_at", "headquartered_at"}
    # symmetric (borders) and non-Link (parent_of) predicates are NOT reversed
    assert "borders" not in map_cmd.REVERSED_PREDICATES
    assert "parent_of" not in map_cmd.REVERSED_PREDICATES


def test_predicate_type_maps_containment_to_relations_and_events():
    from mobrpg.commands import map_cmd
    assert map_cmd.predicate_type("part_of") == "Link"
    assert map_cmd.predicate_type("member_of") == "Membership"   # still an event
    assert map_cmd.predicate_type("owns") == "Reign"
    assert map_cmd.predicate_type("knows") == "Generic"          # sanctioned, unmapped
    assert "Parent" in map_cmd.RELATION_TYPES and "Membership" not in map_cmd.RELATION_TYPES


def test_predicate_type_covers_sanctioned_spatial_vocabulary():
    """Spatial types resolve to structural relations, not Generic events. They
    map to Link, NOT Parent: Parent/Child/Spouse are genealogy between people
    (only consumer: PersonService.getSiblings) and the backend auto-creates a
    reciprocal row for them. Place containment is a single Link row. Mapping
    spatial predicates to Parent was wrong in domain and inverted in direction
    -- (S, Parent, T) asserts S is the parent of T, so `Corwin IV part_of
    Corwin System` claimed the planet parented its own star system."""
    from mobrpg.commands import map_cmd
    assert map_cmd.predicate_type("located_at") == "Link"
    assert map_cmd.predicate_type("headquartered_at") == "Link"
    assert map_cmd.predicate_type("part_of") == "Link"
    assert map_cmd.predicate_type("borders") == "Link"
    # genealogy: the enum's actual purpose
    assert map_cmd.predicate_type("parent_of") == "Parent"
    assert map_cmd.predicate_type("spouse_of") == "Spouse"


def test_predicate_type_covers_sanctioned_event_vocabulary():
    """Sanctioned predicates must resolve to named eventTypes rather than
    falling through to Generic. Values come from the ontology: `commands` and
    `serves` group under Employ (the service-hierarchy cluster) rather than
    Leadership/Membership, which is where the hand-maintained table disagreed."""
    from mobrpg.commands import map_cmd
    assert map_cmd.predicate_type("at_war_with") == "War"
    assert map_cmd.predicate_type("enemy_of") == "War"
    assert map_cmd.predicate_type("leads") == "Leadership"
    assert map_cmd.predicate_type("rules") == "Reign"
    assert map_cmd.predicate_type("commands") == "Employ"
    assert map_cmd.predicate_type("serves") == "Employ"
    # previously fell through to Generic because the table omitted them
    assert map_cmd.predicate_type("founded") == "Membership"
    assert map_cmd.predicate_type("infiltrates") == "Membership"
    assert map_cmd.predicate_type("supplies") == "Employ"
    assert map_cmd.predicate_type("conspires_against") == "War"


def test_element_kinds_are_derived_from_the_ontology():
    """Entity-kind -> element-kind is a projection of our types onto mobRPG's, so
    it belongs in the export, not in the client."""
    import json
    from mobrpg.commands import map_cmd
    with open(map_cmd._ONTOLOGY_PATH, encoding="utf-8") as fh:
        ontology = json.load(fh)
    expected = {k: v for k, v in ontology["mobrpg_element_kind"].items()
                if not k.startswith("$")}
    assert map_cmd.KINDS == expected
    assert map_cmd.KINDS["location"] == "political"   # default; nature axis can override


@pytest.mark.parametrize("location_type,target,classifier", [
    ("planet", "landfeature", "Planet"),
    ("icy planet", "landfeature", "Planet"),               # head noun
    ("toxic-atmosphere planet", "landfeature", "Planet"),  # head noun
    ("planet (habitable — for now)", "landfeature", "Planet"),  # parenthetical dropped
    ("gas giant", "landfeature", "Planet"),               # exact multiword
    ("star system", "landfeature", "System"),
    ("asteroid belt", "landfeature", "Asteroid"),
    ("gravitational anomaly", "landfeature", "Anomaly"),
    ("space station", "political", None),
    ("trade route", "political", None),
    ("research facility", "political", None),             # head noun 'facility'
])
def test_location_nature_axis_routes_from_the_ontology(location_type, target, classifier):
    """The natural/built axis is ontology, so a vault gets correct routing without
    hand-editing its map. This is the defect that would have reclassified 38
    planets/moons/stars as Political over existing LandFeature elements."""
    from mobrpg.commands import map_cmd
    r = map_cmd._route_location(location_type, {"political/type": {}})
    assert r["target"] == target
    if classifier:
        assert r["landFeatureType"] == classifier


def test_natural_axis_outranks_an_existing_political_type():
    """A world carrying 'Planet' as a PoliticalType got it from a bad push;
    binding to it would re-commit the error."""
    from mobrpg.commands import map_cmd
    r = map_cmd._route_location("planet", {"political/type": {"planet": "bad-id"}})
    assert r["target"] == "landfeature" and r["landFeatureType"] == "Planet"


def test_head_noun_matching_does_not_over_reach():
    """Only the head noun is tested, so a built place named after a celestial
    body is not mistaken for one."""
    from mobrpg.commands import map_cmd
    assert map_cmd._route_location("Planet Hollywood", {"political/type": {}})["target"] == "political"


def test_event_types_are_derived_from_the_ontology():
    """Both predicate tables derive from the export, so the CLI cannot hold an
    opinion that silently contradicts the ontology — which is exactly how
    commands/serves/participated_in drifted apart."""
    import json
    from mobrpg.commands import map_cmd
    with open(map_cmd._ONTOLOGY_PATH, encoding="utf-8") as fh:
        ontology = json.load(fh)
    expected = {p["type"]: p["mobrpg_event_type"] for p in ontology["predicates"]
                if p.get("mobrpg_event_type") and p["mobrpg_event_type"] != "Generic"}
    assert map_cmd.PREDICATE_EVENTTYPE == expected
    assert set(map_cmd.PREDICATE_EVENTTYPE.values()) <= set(ontology["mobrpg_event_type_enum"])


@pytest.mark.parametrize("predicate", [
    "contains", "hosts", "adjacent_to", "married_to",      # ex-structural aliases
    "led_by", "directed_by", "reign",                      # ex-eventtype aliases
    "charter_house_of", "pattern_echo", "owned_by",        # vault drift
])
def test_predicate_type_rejects_off_vocabulary_predicates(predicate):
    """Off-vocabulary predicates must fail, not resolve. Coercing them (to
    Generic, or via a back-compat alias) is what let vault drift reach mobRPG
    as untyped events — the vault is the thing to fix."""
    from mobrpg.commands import map_cmd
    with pytest.raises(map_cmd.UnknownPredicate):
        map_cmd.predicate_type(predicate)


def test_unknown_predicate_aggregate_lists_every_offender():
    """A drifted vault should be fixable in one pass, so the error names all of
    them rather than dying on the first."""
    from mobrpg.commands import map_cmd
    err = map_cmd.UnknownPredicate.aggregate(["contains", "hosts"])
    assert "contains" in str(err) and "hosts" in str(err) and "2 predicate" in str(err)


def test_every_mapped_predicate_is_in_the_ontology():
    """Guard against the original defect: the tables were keyed on predicates
    observed in vault data rather than on the ontology. Every key in both
    tables must exist in the controlled vocabulary, with no alias escape hatch."""
    from mobrpg.commands import map_cmd
    keys = set(map_cmd.PREDICATE_RELATION) | set(map_cmd.PREDICATE_EVENTTYPE)
    unsanctioned = keys - set(map_cmd.ONTOLOGY_PREDICATES)
    assert not unsanctioned, f"unsanctioned predicates in map: {sorted(unsanctioned)}"


def test_structural_relations_are_derived_from_the_ontology():
    """WorldElementRelationType is a mobRPG backend enum, stable across worlds,
    so the mapping belongs in the ontology export rather than in CLI code. This
    asserts the module derives it rather than restating it — the values must
    match the export exactly, and every value must be a member of the enum."""
    import json
    from mobrpg.commands import map_cmd
    with open(map_cmd._ONTOLOGY_PATH, encoding="utf-8") as fh:
        ontology = json.load(fh)
    expected = {p["type"]: p["mobrpg_relation_type"] for p in ontology["predicates"]
                if p.get("mobrpg_relation_type")}
    assert map_cmd.PREDICATE_RELATION == expected
    assert set(map_cmd.PREDICATE_RELATION.values()) <= set(ontology["mobrpg_relation_type_enum"])
    # every predicate carries the field, so the export cannot silently omit one
    assert all("mobrpg_relation_type" in p for p in ontology["predicates"])


def test_relation_type_wins_over_event_type():
    """A predicate with a relation type is stored as a direct relation, so its
    eventType does not apply. Documents the precedence the ontology comment
    describes."""
    from mobrpg.commands import map_cmd
    assert "spouse_of" in map_cmd.PREDICATE_RELATION
    assert map_cmd.predicate_type("spouse_of") == "Spouse"


def test_build_group_person_full(tmp_path):
    mp = _map()
    mp["classifiers"]["profession"] = {"Priest": {"mobrpgId": "prof-real"}}
    mp["classifiers"]["sex"] = {"female": {"name": "Female"}}
    mp["relationshipTypes"] = {"friend_of": "Generic"}
    idx = {suggest._key("Nathaniel Rooke"): "rooke-id"}
    ent = {"path": str(tmp_path / "Characters/NPCs/Imogen_Bellamy.md"), "kind": "npc",
           "name": "Imogen Bellamy", "aliases": [], "description": "<p>x</p>",
           "occupation": "Priest", "gender": "Female", "location_type": None,
           "faction_type": None, "creature_type": None,
           "relationships": [{"target": "Nathaniel_Rooke", "predicate": "friend_of", "desc": ""}]}
    items, reports = suggest.build_group(ent, mp, idx, set(), "race-h", str(tmp_path), "canticle", 1)
    assert items[0]["ref"] == "e1" and items[0]["payload"]["data"]["type"] == "Person"
    types = {i["payload"]["data"]["type"] for i in items if i["operation"] == "CreateElement"}
    assert {"Person", "Sex", "Event"} <= types    # profession is bound → no Profession create
    assert all(i["operation"] in ("CreateElement", "AddRelation") for i in items)


def test_chunk_groups_packs_and_never_splits():
    g1 = [{"x": i} for i in range(60)]
    g2 = [{"y": i} for i in range(60)]
    g3 = [{"z": i} for i in range(10)]
    chunks = suggest.chunk_groups([g1, g2, g3], cap=100)
    assert len(chunks) == 2
    assert len(chunks[0]) == 60 and len(chunks[1]) == 70   # g1 | g2+g3
    assert chunks[0] == g1                                 # group kept intact


def test_chunk_groups_oversized_group_errors():
    import pytest
    with pytest.raises(ValueError):
        suggest.chunk_groups([[{"x": i} for i in range(101)]], cap=100)


import json
from mobrpg import client


def test_run_dry_run_end_to_end(tmp_path, monkeypatch, capsys):
    # minimal vault
    d = tmp_path / "vault"
    (d / "Characters/NPCs").mkdir(parents=True)
    (d / "_meta").mkdir(parents=True)
    (d / "Characters/NPCs/Imogen_Bellamy.md").write_text(
        '---\ntype: npc\ntags:\n  - chapter-1\noccupation: "Priest"\ngender: Female\n---\nBody.\n',
        encoding="utf-8")
    (d / "_meta/mobrpg-map.json").write_text(json.dumps(_map()), encoding="utf-8")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    def boom(method, *a, **k):
        if method != "GET":
            raise AssertionError("no write in dry-run")
        return _empty_live()   # the #179 preflight reads the live world
    monkeypatch.setattr(client, "_request", boom)

    rc = suggest.run(["w1", "--vault", str(d),
                      "--chapter", "chapter-1", "--out", str(tmp_path / "out")])
    assert rc == 0
    out = capsys.readouterr().out
    assert "DRY-RUN" in out and "Imogen Bellamy" in out


def test_run_namespace_and_label_not_hardcoded_canticle(tmp_path, monkeypatch, capsys):
    # A map missing vaultNamespace must NOT silently fall back to "canticle" —
    # derive it from the vault (basename here) so externalRefs correlate. And the
    # batch label must be derived, not hardcoded "Canticle".
    d = tmp_path / "space_game"
    (d / "Characters/NPCs").mkdir(parents=True)
    (d / "_meta").mkdir(parents=True)
    (d / "Characters/NPCs/Imogen_Bellamy.md").write_text(
        '---\ntype: npc\noccupation: "Priest"\ngender: Female\n---\nBody.\n', encoding="utf-8")
    mp = _map()
    del mp["vaultNamespace"]  # older map without the field
    (d / "_meta/mobrpg-map.json").write_text(json.dumps(mp), encoding="utf-8")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda *a, **k: _empty_live())
    rc = suggest.run(["w1", "--vault", str(d),
                      "--out", str(tmp_path / "out")])
    assert rc == 0
    out = capsys.readouterr().out
    assert "space_game:Characters/NPCs/Imogen_Bellamy" in out
    assert "space_game suggest" in out
    assert "canticle:" not in out.lower()
    assert "Canticle suggest" not in out


def test_partition_entities_splits_linked_from_netnew():
    # An entity whose name (or an already-known key) resolves to an upstream
    # element id must NOT be re-created; the rest are net-new.
    ents = [{"name": "Imogen Bellamy", "aliases": []},
            {"name": "British Museum", "aliases": []},
            {"name": "Brand New NPC", "aliases": []}]
    ent_id_by_key = {suggest._key("Imogen Bellamy"): "im-id",
                     suggest._key("British Museum"): "bm-id"}
    netnew, linked, submitted = suggest.partition_entities(ents, ent_id_by_key)
    assert {e["name"] for e in netnew} == {"Brand New NPC"}
    assert {e["name"] for e in linked} == {"Imogen Bellamy", "British Museum"}
    assert submitted == []


def test_partition_entities_excludes_already_submitted():
    # An entity whose node already carries a pending/dismissed suggestion must NOT
    # be re-filed — that would duplicate the card already in the reviewer's queue.
    ents = [{"name": "New Loc"}, {"name": "Linked Loc"}, {"name": "Pending Loc"}]
    ent_id_by_key = {suggest._key("Linked Loc"): "real-id"}
    submitted_keys = {suggest._key("Pending Loc")}
    net_new, linked, submitted = suggest.partition_entities(
        ents, ent_id_by_key, submitted_keys)
    assert [e["name"] for e in net_new] == ["New Loc"]
    assert [e["name"] for e in linked] == ["Linked Loc"]
    assert [e["name"] for e in submitted] == ["Pending Loc"]


def test_node_index_flags_pending_and_dismissed_as_submitted(tmp_path):
    from mobrpg import node
    (tmp_path / "Locations").mkdir(parents=True)

    def write(name, eid, rs):
        nd = {"world_id": "", "external_ref": f"space_game:Locations/{name}",
              "element_id": eid, "element_kind": "Political", "review_state": rs,
              "relationships": [], "languages": []}
        (tmp_path / "Locations" / f"{name}.md").write_text(
            "---\ntype: location\n" + node.emit_node(nd) + "---\nBody\n", encoding="utf-8")

    write("Accepted Loc", "acc-id", "accepted")
    write("Pending Loc", None, "pending")
    write("Dismissed Loc", None, "dismissed")
    write("New Loc", None, "")
    idx, linked, submitted = suggest.node_index(str(tmp_path))
    assert suggest._key("Accepted Loc") in idx          # linked by element_id
    assert suggest._exact("Pending Loc") in submitted      # already filed, awaiting review
    assert suggest._exact("Dismissed Loc") in submitted    # already filed, rejected
    assert suggest._exact("New Loc") not in submitted
    assert suggest._exact("Accepted Loc") not in submitted


def test_node_index_holds_elements_deleted_upstream(tmp_path):
    """A note pull-canon stamped `deleted` — the element is gone from the live
    world because the GM removed it — must never be re-suggested. It clears the
    element_id check (the id was dropped with the element), so without an explicit
    hold it reads as net-new and the deletion is silently undone on every run."""
    from mobrpg import node
    (tmp_path / "Items & Artifacts").mkdir(parents=True)
    nd = {"world_id": "", "external_ref": "space_game:Items & Artifacts/Gone Item",
          "element_id": None, "element_kind": "Item", "review_state": "deleted",
          "review_note": "Element deleted upstream in mobRPG.",
          "relationships": [], "languages": []}
    (tmp_path / "Items & Artifacts" / "Gone Item.md").write_text(
        "---\ntype: item\n" + node.emit_node(nd) + "---\nBody\n", encoding="utf-8")

    idx, _linked, submitted = suggest.node_index(str(tmp_path))
    assert suggest._key("Gone Item") not in idx          # no live element to link to
    assert suggest._exact("Gone Item") in submitted      # ...but still not re-filed


def test_run_skips_already_linked_creates(tmp_path, monkeypatch, capsys):
    # The central fix: `suggest` must NOT re-file an already-upstream entity as a
    # brand-new CreateElement. A note carrying a mobrpg: node with an element_id is
    # already linked; only the genuinely net-new note becomes a CreateElement.
    from mobrpg import node
    d = tmp_path / "space_game"
    (d / "Characters/NPCs").mkdir(parents=True)
    (d / "_meta").mkdir(parents=True)
    linked_node = {"world_id": "", "external_ref": "space_game:Characters/NPCs/Imogen_Bellamy",
                   "element_id": "im-id", "element_kind": "Person", "review_state": "accepted",
                   "relationships": [], "languages": []}
    (d / "Characters/NPCs/Imogen_Bellamy.md").write_text(
        "---\ntype: npc\noccupation: \"Priest\"\ngender: Female\n"
        + node.emit_node(linked_node) + "---\nBody.\n", encoding="utf-8")
    (d / "Characters/NPCs/Brand_New.md").write_text(
        '---\ntype: npc\noccupation: "Priest"\ngender: Female\n---\nBody.\n', encoding="utf-8")
    (d / "_meta/mobrpg-map.json").write_text(json.dumps(_map()), encoding="utf-8")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda *a, **k: _empty_live())

    rc = suggest.run(["w1", "--vault", str(d),
                      "--out", str(tmp_path / "out")])
    assert rc == 0
    out = capsys.readouterr().out
    # net-new is created; already-linked is not re-created
    assert "CreateElement" in out and "Brand New" in out
    assert "Imogen Bellamy" not in out.split("skip")[0]  # not in the create summary
    # a batch JSON was written — assert Imogen has NO CreateElement item anywhere
    batch = json.load(open(tmp_path / "out" / "suggest-batch-1.json"))
    created = [it["payload"]["name"] for it in batch["suggestions"]
               if it.get("operation") == "CreateElement"]
    assert "Brand New" in created
    assert "Imogen Bellamy" not in created
    # and the run reports the linked entity was skipped
    assert "1" in out and "linked" in out.lower()


def test_determined_for_person_and_locations():
    mp = _map()
    mp["classifiers"]["profession"] = {"Priest": {"mobrpgId": "p1", "name": "Priest"}}
    mp["classifiers"]["sex"] = {"female": {"name": "Female"}}
    person = {"kind": "npc", "occupation": "Priest, cultist", "gender": "Female",
              "location_type": None, "faction_type": None, "creature_type": None}
    assert suggest.determined_for(person, mp) == {
        "profession": "Priest", "race": "Human", "sex": "Female"}

    built = {"kind": "location", "location_type": "Museum"}
    assert suggest.determined_for(built, mp) == {"political_type": "Museum"}
    natural = {"kind": "location", "location_type": "River"}
    assert suggest.determined_for(natural, mp) == {"land_feature_type": "River"}

    item = {"kind": "item"}
    assert suggest.determined_for(item, mp) == {"item_type": "Generic"}


import os as _os
from mobrpg import node as _node


def test_build_node_person(tmp_path):
    mp = _map()
    mp["classifiers"]["sex"] = {"female": {"name": "Female"}}
    ent = {"path": str(tmp_path / "Characters/NPCs/Imogen_Bellamy.md"), "kind": "npc",
           "name": "Imogen Bellamy", "aliases": ["Bells"], "description": "<p>x</p>",
           "occupation": "Priest", "gender": "Female", "location_type": None,
           "faction_type": None, "creature_type": None,
           "relationships": [{"target": "Nathaniel_Rooke", "predicate": "friend_of", "desc": ""}]}
    n = suggest.build_node(ent, mp, "canticle", str(tmp_path))
    assert n["external_ref"] == "canticle:Characters/NPCs/Imogen_Bellamy"
    assert n["element_id"] is None and n["review_state"] == "pending"
    assert n["element_kind"] == "Person"
    assert n["determined"] == {"profession": "Priest", "race": "Human", "sex": "Female"}
    assert n["relationships"][0] == {
        "predicate": "friend_of", "target": "Nathaniel_Rooke",
        "event_type": "Generic", "event_id": None, "review_state": "pending"}
    assert "content_hash" not in n


def test_write_back_writes_then_skips(tmp_path):
    mp = _map()
    d = tmp_path
    (d / "Characters/NPCs").mkdir(parents=True)
    f = d / "Characters/NPCs/Imogen_Bellamy.md"
    f.write_text('---\ntype: npc\noccupation: "Priest"\n---\nBody.\n', encoding="utf-8")
    ents = suggest.collect_entities(str(d), only="imogen")
    w, s = suggest.write_back(ents, mp, str(d), "canticle", execute=True)
    assert (w, s) == (1, 0)
    assert _node.read_node(f.read_text())["review_state"] == "pending"
    # second pass: unchanged content → skip, file untouched
    before = f.read_text()
    w2, s2 = suggest.write_back(suggest.collect_entities(str(d), only="imogen"),
                               mp, str(d), "canticle", execute=True)
    assert (w2, s2) == (0, 1)
    assert f.read_text() == before


def test_write_back_leaves_accepted_note_to_pull_paths(tmp_path):
    """An already-ratified note (accepted + element_id) is owned by the pull
    paths — write_back must skip it outright, so a payload-affecting vault edit
    can neither rewrite it nor wipe its canon link.
    """
    mp = _map()
    d = tmp_path
    (d / "Characters/NPCs").mkdir(parents=True)
    f = d / "Characters/NPCs/Imogen_Bellamy.md"
    f.write_text('---\ntype: npc\noccupation: "Priest"\n---\nBody.\n', encoding="utf-8")

    # Establish the node, then ratify it the way pull-canon would.
    suggest.write_back(suggest.collect_entities(str(d), only="imogen"),
                       mp, str(d), "canticle", execute=True)
    n = _node.read_node(f.read_text())
    n["element_id"], n["review_state"] = "E-123", "accepted"
    f.write_text(_node.write_node(f.read_text(), n), encoding="utf-8")

    # GM edits payload-affecting content (occupation → new determined profession).
    f.write_text(f.read_text().replace('occupation: "Priest"',
                                        'occupation: "Linguist"'), encoding="utf-8")
    before = f.read_text()

    w, s = suggest.write_back(suggest.collect_entities(str(d), only="imogen"),
                              mp, str(d), "canticle", execute=True)
    assert (w, s) == (0, 1)                        # accepted+id → skipped
    assert f.read_text() == before                 # file untouched, link intact
    after = _node.read_node(f.read_text())
    assert after["element_id"] == "E-123"
    assert after["review_state"] == "accepted"


def test_write_back_skips_pending_and_dismissed_by_state(tmp_path):
    # A note whose existing node is "pending" (or "dismissed") is owned by the
    # review/pull paths — write_back must count it skipped on review_state alone,
    # even when a fresh build would produce different content.
    # (_vault's Imogen carries an off-vocabulary predicate that build_node rejects,
    # so this seeds a minimal note the way the sibling write_back tests do.)
    mp = _map()
    d = tmp_path
    (d / "Characters/NPCs").mkdir(parents=True)
    f = d / "Characters/NPCs/Imogen_Bellamy.md"
    f.write_text('---\ntype: npc\noccupation: "Priest"\n---\nBody.\n', encoding="utf-8")
    w, s = suggest.write_back(suggest.collect_entities(str(d), only="imogen"),
                              mp, str(d), "canticle", execute=True)
    assert (w, s) == (1, 0)                                # fresh node stamped, "pending"
    # Make the stored content diverge from what a fresh build would produce.
    n = _node.read_node(f.read_text())
    assert n["review_state"] == "pending"
    n["determined"] = {"profession": "STALE"}
    f.write_text(_node.write_node(f.read_text(), n), encoding="utf-8")
    before = f.read_text()
    w2, s2 = suggest.write_back(suggest.collect_entities(str(d), only="imogen"),
                               mp, str(d), "canticle", execute=True)
    assert (w2, s2) == (0, 1)                              # skipped on state alone
    assert f.read_text() == before                         # file untouched


def test_write_back_preserves_a_node_deleted_upstream(tmp_path):
    # A `deleted` node records the GM removing the element upstream. It carries no
    # element_id, so the accepted-branch guard does not cover it — only the state
    # check stops write_back stamping a fresh "pending" node over the deletion and
    # its review_note, which would re-open a question the GM already closed.
    mp = _map()
    d = tmp_path
    (d / "Characters/NPCs").mkdir(parents=True)
    f = d / "Characters/NPCs/Imogen_Bellamy.md"
    f.write_text('---\ntype: npc\noccupation: "Priest"\n---\nBody.\n', encoding="utf-8")
    suggest.write_back(suggest.collect_entities(str(d), only="imogen"),
                       mp, str(d), "canticle", execute=True)
    n = _node.read_node(f.read_text())
    n["review_state"] = "deleted"
    n["review_note"] = "Element deleted upstream in mobRPG."
    f.write_text(_node.write_node(f.read_text(), n), encoding="utf-8")
    before = f.read_text()
    w, s = suggest.write_back(suggest.collect_entities(str(d), only="imogen"),
                              mp, str(d), "canticle", execute=True)
    assert (w, s) == (0, 1)
    assert f.read_text() == before                         # deletion record intact


def test_read_note_without_closing_fence_does_not_crash(tmp_path):
    # B2: a note that opens with '---' but has no closing fence must be treated as
    # body-only, NOT crash. The banned `str.split("---", 2)` raises
    # ValueError: not enough values to unpack and aborts the whole suggest run.
    p = tmp_path / "note.md"
    p.write_text("---\nx\n\nbody\n", encoding="utf-8")
    fm, body = suggest._read(str(p))
    assert fm == ""
    assert "body" in body


def test_read_note_inline_dashes_not_misparsed(tmp_path):
    # B2: a lone '--- inline ---' line has no real frontmatter fence, so
    # str.split("---", 2) misparses it. It must be treated as body-only.
    p = tmp_path / "n.md"
    p.write_text("--- inline ---\nreal body\n", encoding="utf-8")
    fm, body = suggest._read(str(p))
    assert fm == ""
    assert "inline" in body and "real body" in body


def test_read_wellformed_frontmatter_still_parses(tmp_path):
    # Regression guard: a properly-fenced note still splits into (fm, body).
    p = tmp_path / "n.md"
    p.write_text("---\noccupation: Priest\n---\nBody text.\n", encoding="utf-8")
    fm, body = suggest._read(str(p))
    assert "occupation: Priest" in fm
    assert "Body text." in body
    assert "occupation" not in body


def test_sex_push_name_strips_markup_and_matches_determined():
    # B3: the sex classifier name bypassed classifier_name(), so a map entry whose
    # stored name predates sanitization ("Male [[Note]]") leaked wikilink markup
    # into the pushed Sex CreateElement, and disagreed with the determined block.
    mp = _map()
    mp["classifiers"]["sex"] = {"male": {"name": "Male [[Note]]", "status": "new"}}
    ent = {"kind": "npc", "occupation": None, "gender": "male", "location_type": None,
           "faction_type": None, "creature_type": None}
    items, _ = suggest.classifier_items(ent, mp, "e1", "race-h", "e1")
    sex = [i for i in items if i["operation"] == "CreateElement"
           and i["payload"]["data"]["type"] == "Sex"]
    assert sex, "expected a Sex create"
    pushed = sex[0]["payload"]["name"]
    assert not (set("[]") & set(pushed)), f"markup leaked into pushed Sex name: {pushed!r}"
    # pushed name agrees with the vault determined block (the B3 divergence)
    assert pushed == suggest.determined_for(ent, mp)["sex"]


def test_discover_race_id_follows_pagination(monkeypatch):
    # The old ?size=500 single fetch had no totalPages handling, so a world with
    # more than one page of races could miss 'Human' entirely.
    pages = {
        0: {"content": [{"name": "Elf", "id": "e"}], "page": {"totalPages": 2}},
        1: {"content": [{"name": "Human", "id": "h"}], "page": {"totalPages": 2}},
    }

    def stub(method, path, *, token=None, query=None, body=None):
        page = (query or {}).get("page", 0)
        return pages.get(page, {"content": [], "page": {"totalPages": 2}})
    monkeypatch.setattr(client, "_request", stub)
    assert suggest.discover_race_id("w1", "tok") == "h"


def test_closest_flags_qualified_near_duplicate_by_head_noun():
    """`location_type` is uncontrolled free text, so a vault authors "hyperspace
    gate" where the world already has "Gate". Edit distance scores that 0.55 —
    under the cutoff — so it would mint a near-duplicate type. The head noun
    catches it, and _bind marks it `review` with the candidate rather than
    binding silently."""
    from mobrpg.commands import map_cmd
    existing = {"gate": "gate-id", "city": "city-id", "starport": "sp-id"}
    assert map_cmd._closest("hyperspace gate", existing) == ("gate", "gate-id")
    r = map_cmd._bind("hyperspace gate", existing, "political/type")
    assert r["status"] == "review" and r["nearExisting"] == "gate" and r["mobrpgId"] is None
    # must not over-reach: no existing type shares these head nouns
    assert map_cmd._closest("trade route", existing) is None
    assert map_cmd._closest("research facility", existing) is None
    # an exact match still binds outright, not review
    assert map_cmd._bind("starport", existing, "political/type")["status"] == "bound"


def test_create_description_honours_vault_only_sections_config(tmp_path):
    # `sync` strips a vault's configured vaultOnlySections from its push; the
    # create path hardcoded the four defaults, so a custom section that sync
    # kept local was published verbatim in the CreateElement description.
    import json as _json

    v = _vault(tmp_path)
    (tmp_path / "_meta").mkdir()
    (tmp_path / "_meta" / "mobrpg-map.json").write_text(
        _json.dumps({"vaultOnlySections": ["GM Notes", "Secrets"]}), encoding="utf-8")
    p = tmp_path / "Characters/NPCs/Imogen_Bellamy.md"
    p.write_text(p.read_text(encoding="utf-8")
                 + "\n## Secrets\n\nShe is the traitor.\n", encoding="utf-8")
    im = suggest.collect_entities(v, only="imogen")[0]
    assert "Body text." in im["description"]
    assert "## Secrets" not in im["description"]
    assert "She is the traitor." not in im["description"]


def test_create_description_config_replaces_the_default_list(tmp_path, capsys):
    # Replace semantics, identical to sync's: a list omitting "GM Notes" opts GM
    # secrets into the push (with the loader's stderr warning), and a default
    # section not on the list is no longer stripped.
    import json as _json

    v = _vault(tmp_path)
    (tmp_path / "_meta").mkdir()
    (tmp_path / "_meta" / "mobrpg-map.json").write_text(
        _json.dumps({"vaultOnlySections": ["Secrets"]}), encoding="utf-8")
    p = tmp_path / "Characters/NPCs/Imogen_Bellamy.md"
    p.write_text(p.read_text(encoding="utf-8")
                 + "\n## GM Notes\n\nShe is the traitor.\n", encoding="utf-8")
    im = suggest.collect_entities(v, only="imogen")[0]
    assert "She is the traitor." in im["description"]
    err = capsys.readouterr().err
    assert "vaultOnlySections" in err and "GM Notes" in err and "PUSHED" in err


# --- issue #179: pre-existing upstream elements and per-batch write-back ---

def _two_npc_vault(tmp_path):
    d = tmp_path / "space_game"
    (d / "Characters/NPCs").mkdir(parents=True)
    (d / "_meta").mkdir(parents=True)
    for name in ("Kate_Broadbeck", "Gary_Johnson"):
        (d / f"Characters/NPCs/{name}.md").write_text(
            '---\ntype: npc\noccupation: "Escort"\ngender: Female\n---\nBody.\n', encoding="utf-8")
    (d / "_meta/mobrpg-map.json").write_text(json.dumps(_map()), encoding="utf-8")
    return d


def test_edge_to_a_held_preexisting_entity_resolves_to_its_live_id(tmp_path, monkeypatch, capsys):
    d = _two_npc_vault(tmp_path)
    (d / "Characters/NPCs/Gary_Johnson.md").write_text(
        '---\ntype: npc\noccupation: "Escort"\ngender: Female\nrelationships:\n'
        '  - target: "[[Kate_Broadbeck]]"\n    type: knows\n---\nBody.\n', encoding="utf-8")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda m, p, **k: (
        {"content": [{"id": "kate-id", "name": "Kate Broadbeck"}], "page": {"totalPages": 1}}
        if p.endswith("/person") else _empty_live()))
    assert suggest.run(["w1", "--vault", str(d), "--out", str(tmp_path / "out")]) == 0
    out = capsys.readouterr().out
    assert "not a world element" not in out
    batch = json.load(open(tmp_path / "out" / "suggest-batch-1.json"))
    assert any("kate-id" in json.dumps(it) for it in batch["suggestions"])


def test_run_holds_entities_that_already_exist_live_and_points_at_adopt(tmp_path, monkeypatch, capsys):
    """Kate exists upstream (accepted from an earlier push) but her note has no
    node. Re-filing her create is skipped server-side and every edge on it 400s
    the batch. The preflight must hold her, name her, and suggest `adopt`."""
    d = _two_npc_vault(tmp_path)
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")

    def live(method, path, **k):
        assert method == "GET"
        if path.endswith("/person"):
            return {"content": [{"id": "kate-id", "name": "Kate Broadbeck"}],
                    "page": {"totalPages": 1}}
        return _empty_live()
    monkeypatch.setattr(client, "_request", live)

    rc = suggest.run(["w1", "--vault", str(d), "--out", str(tmp_path / "out")])
    assert rc == 0
    out = capsys.readouterr().out
    assert "[held] 1 entit(y/ies) already exist upstream" in out
    assert "Kate Broadbeck" in out.split("[held]")[1].split("\n")[0]
    assert "mobrpg adopt w1" in out
    batch = json.load(open(tmp_path / "out" / "suggest-batch-1.json"))
    created = [it["payload"]["name"] for it in batch["suggestions"]
               if it.get("operation") == "CreateElement" and it.get("externalRef")]
    assert created == ["Gary Johnson"]


def test_run_ambiguous_live_match_is_held_not_guessed(tmp_path, monkeypatch, capsys):
    d = _two_npc_vault(tmp_path)
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda m, p, **k: (
        {"content": [{"id": "k1", "name": "Kate Broadbeck"}, {"id": "k2", "name": "Kate Broadbeck"}],
         "page": {"totalPages": 1}} if p.endswith("/person") else _empty_live()))
    rc = suggest.run(["w1", "--vault", str(d), "--out", str(tmp_path / "out")])
    assert rc == 0
    out = capsys.readouterr().out
    assert "ambiguous live name match: Kate Broadbeck (2 matches)" in out


def _execute_with(monkeypatch, post):
    """Route GETs to an empty live world and POSTs to `post(body)`."""
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")

    def fake(method, path, *, token=None, query=None, body=None):
        if method == "GET":
            return _empty_live()
        return post(body)
    monkeypatch.setattr(client, "_request", fake)


def test_write_back_stamps_only_after_the_post_succeeds(tmp_path, monkeypatch, capsys):
    from mobrpg import node
    d = _two_npc_vault(tmp_path)

    def post(body):
        raise client.ApiError(400, '{"status":400,"error":"Bad Request"}', "/world/w1/suggestion")
    _execute_with(monkeypatch, post)

    rc = suggest.run(["w1", "--vault", str(d), "--out", str(tmp_path / "out"),
                      "--execute", "--all", "--write-back"])
    assert rc == 1
    err = capsys.readouterr().err
    assert "ERROR on batch 1" in err
    assert "mobrpg adopt w1" in err                     # the 400 hint
    assert "batch 1 not stamped" in err
    for name in ("Kate_Broadbeck", "Gary_Johnson"):
        txt = (d / f"Characters/NPCs/{name}.md").read_text()
        assert node.read_node(txt) is None, f"{name} must not carry a pending node"


def test_write_back_stamps_accepted_batch_but_not_refused_refs(tmp_path, monkeypatch, capsys):
    from mobrpg import node
    d = _two_npc_vault(tmp_path)

    def post(body):
        rows = []
        for it in body["suggestions"]:
            if it.get("operation") != "CreateElement" or not it.get("externalRef"):
                continue
            ref = it["externalRef"]
            rows.append({"id": ref, "externalRef": ref, "operation": "CreateElement",
                         "payload": it["payload"],
                         "reviewState": "Accepted" if ref.endswith("Kate_Broadbeck") else "Pending"})
        return {"suggestions": rows, "updatedIds": []}
    _execute_with(monkeypatch, post)

    rc = suggest.run(["w1", "--vault", str(d), "--out", str(tmp_path / "out"),
                      "--execute", "--all", "--write-back"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "write-back: batch 1 — 1 node(s) written" in out
    assert "1 refused by the server (not stamped)" in out
    gary = node.read_node((d / "Characters/NPCs/Gary_Johnson.md").read_text())
    assert gary and gary["review_state"] == "pending"
    kate = node.read_node((d / "Characters/NPCs/Kate_Broadbeck.md").read_text())
    assert kate is None


def test_write_back_stamps_unsent_on_a_line_the_push_did_not_file(tmp_path, monkeypatch):
    # #1019: `pending` means "in the GM's queue"; a line with no suggestion is `unsent`
    from mobrpg import node
    d = _two_npc_vault(tmp_path)
    (d / "Characters/NPCs/Gary_Johnson.md").write_text(
        '---\ntype: npc\noccupation: "Escort"\ngender: Female\nrelationships:\n'
        '  - target: "[[Kate_Broadbeck]]"\n    type: knows\n'
        '  - target: "[[Nowhere Much]]"\n    type: knows\n---\nBody.\n', encoding="utf-8")

    def post(body):
        assert all("_rel" not in it for it in body["suggestions"])
        rows = [{"id": it["externalRef"], "externalRef": it["externalRef"],
                 "operation": "CreateElement", "payload": it["payload"],
                 "reviewState": "Pending"}
                for it in body["suggestions"]
                if it.get("operation") == "CreateElement" and it.get("externalRef")]
        return {"suggestions": rows, "updatedIds": []}
    _execute_with(monkeypatch, post)
    rc = suggest.run(["w1", "--vault", str(d), "--out", str(tmp_path / "out"),
                      "--execute", "--all", "--write-back"])
    assert rc == 0
    gary = node.read_node((d / "Characters/NPCs/Gary_Johnson.md").read_text())
    assert {r["target"]: r["review_state"] for r in gary["relationships"]} == {
        "Kate_Broadbeck": "pending", "Nowhere Much": "unsent"}
    kate = next(r for r in gary["relationships"] if r["target"] == "Kate_Broadbeck")
    assert kate["rel_ref"] == "canticle:rel/Characters/NPCs/Gary_Johnson/knows/katebroadbeck"


def test_dry_run_write_back_changes_no_files(tmp_path, monkeypatch, capsys):
    from mobrpg import node
    d = _two_npc_vault(tmp_path)
    _execute_with(monkeypatch, lambda body: (_ for _ in ()).throw(AssertionError("no POST in dry-run")))
    rc = suggest.run(["w1", "--vault", str(d), "--out", str(tmp_path / "out"), "--write-back"])
    assert rc == 0
    assert "would be written" in capsys.readouterr().out
    assert node.read_node((d / "Characters/NPCs/Gary_Johnson.md").read_text()) is None



# #212: GM-only aliases resolve in the vault and never go upstream.
def test_aliases_does_not_read_gm_aliases():
    fm = 'type: npc\ngm_aliases:\n  - Elias Crowe\naliases:\n  - Vane\n'
    assert suggest._aliases(fm) == ["Vane"]
    assert suggest._gm_aliases(fm) == ["Elias Crowe"]


def test_gm_alias_also_under_aliases_is_kept_back():
    fm = 'type: npc\naliases: [Vane, "The Crimson Hand"]\ngm_aliases: ["The Crimson Hand"]\n'
    assert suggest._aliases(fm) == ["Vane"]


def test_list_field_accepts_a_scalar_string():
    # `gm_aliases: Elias Crowe` (a bare string, not a YAML list) must be
    # treated as a one-item list, not silently ignored — an author who types
    # a single alias without list syntax still gets it kept secret.
    fm = 'type: npc\ngm_aliases: Elias Crowe\naliases: [Vane]\n'
    assert suggest._list_field(fm, "gm_aliases", scalar=True) == ["Elias Crowe"]
    assert suggest._gm_aliases(fm) == ["Elias Crowe"]
    assert suggest._aliases(fm) == ["Vane"]


def test_list_field_scalar_with_quotes_and_comment():
    fm = 'gm_aliases: "Elias Crowe"  # secret\n'
    assert suggest._list_field(fm, "gm_aliases", scalar=True) == ["Elias Crowe"]


def test_list_field_empty_scalar_is_empty_list():
    fm = 'gm_aliases:\naliases: [Vane]\n'
    assert suggest._list_field(fm, "gm_aliases", scalar=True) == []


def test_list_field_drops_a_trailing_yaml_comment():
    fm = 'aliases:\n  - Elias Crowe # secret\n  - "Red # Hand"\ngm_aliases:\n  - Elias Crowe\n'
    assert suggest._list_field(fm, "aliases") == ["Elias Crowe", "Red # Hand"]
    assert suggest._aliases(fm) == ["Red # Hand"]


def _gm_vault(tmp_path):
    def w(rel, fm, body="Body text."):
        p = tmp_path / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(f"---\n{fm}\n---\n{body}\n", encoding="utf-8")
    w("Characters/NPCs/Lord_Vane.md",
      'type: npc\naliases: [Vane]\ngm_aliases: ["Elias Crowe", "Ada Marsh"]')
    w("Characters/NPCs/Ada_Marsh.md",
      'type: npc\noccupation: "Valet to [[Elias Crowe]]"\nrelationships:\n'
      '  - target: "[[Elias Crowe]]"\n    type: fears\n'
      '    description: "Knows he is [[Elias Crowe]]"\n'
      '  - target: "[[The Veiled One]]"\n    type: serves',
      body="Ada saw [[Elias Crowe]] and [[elias crowe#Past|a shadow]].")
    # An owner outside the entity folders still owns its secret.
    w("_GM/Villains/Mara.md", 'type: npc\ngm_aliases: ["The Veiled One"]')
    # A GM-only note named after a secret must not claim it.
    w("_GM/Elias_Crowe.md", 'type: npc')
    return str(tmp_path)


def test_gm_alias_owners_skips_a_name_another_note_owns(tmp_path):
    owners = suggest.gm_alias_owners(_gm_vault(tmp_path))
    # Ada Marsh is a real note, so Lord Vane doesn't own the name: links to it
    # stay put, but it is still a secret when used as another link's label.
    assert owners == {suggest._key("Elias Crowe"): "Lord Vane",
                      suggest._key("Ada Marsh"): "",
                      suggest._key("The Veiled One"): "Mara"}


def test_a_secret_label_is_dropped_even_when_another_page_has_that_name(tmp_path):
    owners = suggest.gm_alias_owners(_gm_vault(tmp_path))
    assert (suggest.unmask_gm_aliases("[[Ada Marsh]] met [[Lord Vane|Ada Marsh]].", owners)
            == "[[Ada Marsh]] met [[Lord Vane]].")


def test_unmask_keeps_anchor_and_label():
    owners = {suggest._key("Elias Crowe"): "Lord Vane"}
    assert (suggest.unmask_gm_aliases("[[Elias Crowe]] / [[elias crowe#Past|x]]", owners)
            == "[[Lord Vane]] / [[Lord Vane#Past|x]]")


def test_unmask_strips_a_secret_piped_label():
    # Obsidian autocomplete writes `[[Public Name|GM Alias]]` when the typed
    # text matched the alias but the note's canonical name is public. The
    # TARGET here is already the owner's public name, so the old unmask (which
    # only ever inspected the target) left the secret label untouched and
    # pushed it verbatim.
    owners = {suggest._key("Elias Crowe"): "Lord Vane"}
    assert (suggest.unmask_gm_aliases("[[Lord Vane|Elias Crowe]]", owners)
            == "[[Lord Vane]]")
    # The anchor form must survive the same rewrite.
    assert (suggest.unmask_gm_aliases("[[Lord Vane#Past|Elias Crowe]]", owners)
            == "[[Lord Vane#Past]]")
    # A label that is not a secret is left exactly as it was.
    assert (suggest.unmask_gm_aliases("[[Lord Vane|the vigilante]]", owners)
            == "[[Lord Vane|the vigilante]]")


def test_collected_entity_carries_no_gm_alias(tmp_path):
    ents = {e["name"]: e for e in suggest.collect_entities(_gm_vault(tmp_path))}
    ada = ents["Ada Marsh"]
    assert "Crowe" not in ada["description"]
    assert "Lord Vane" in ada["description"]
    assert [r["target"] for r in ada["relationships"]] == ["Lord Vane", "Mara"]
    assert "Crowe" not in str(ada)
    assert "Veiled" not in str(ada)
    assert "Crowe" not in str(ents["Lord Vane"])


def test_list_field_skips_a_scalar_aliases():
    fm = "name: Vane\naliases: Lord Vane\ngm_aliases: Elias Crowe\n"
    assert suggest._list_field(fm, "aliases") == []
    assert suggest._gm_aliases(fm) == ["Elias Crowe"]


def test_template_empty_gm_aliases_is_no_secret():
    # The exact line every entity template ships.
    fm = "name: Aaron\naliases: []\ngm_aliases: []        # secret names: resolve links, never publish\n"
    assert suggest._gm_aliases(fm) == []
    for empty in ("gm_aliases: ~\n", "gm_aliases: null\n", "gm_aliases:\n"):
        assert suggest._gm_aliases("name: A\n" + empty) == []


def test_scalar_gm_aliases_does_not_swallow_the_next_line():
    fm = 'name: Vane\ngm_aliases: Elias Crowe\n# a comment\n"quoted": 1\n'
    assert suggest._gm_aliases(fm) == ["Elias Crowe"]


def test_gm_alias_owners_ignores_a_name_with_no_key(tmp_path):
    npc = tmp_path / "Characters" / "NPCs"
    npc.mkdir(parents=True)
    (npc / "Aaron.md").write_text("---\nname: Aaron\ngm_aliases: [Москва]\n---\nBody.\n",
                                  encoding="utf-8")
    owners = suggest.gm_alias_owners(str(tmp_path))
    assert "" not in owners
    assert suggest.unmask_gm_aliases("Went to [[Tokyo|東京]].", owners) == "Went to [[Tokyo|東京]]."


def test_a_relationship_to_a_name_another_note_owns_keeps_its_target(tmp_path):
    vault = _gm_vault(tmp_path)
    p = tmp_path / "Characters" / "NPCs" / "Beck.md"
    p.write_text('---\ntype: npc\nrelationships:\n  - target: "[[Ada Marsh]]"\n'
                 '    type: knows\n---\nBody.\n', encoding="utf-8")
    beck = [e for e in suggest.collect_entities(vault) if e["name"] == "Beck"][0]
    assert [r["target"] for r in beck["relationships"]] == ["Ada Marsh"]


def test_quoted_gm_aliases_are_decoded():
    assert suggest._gm_aliases("gm_aliases: 'O''Neil'  # secret\n") == ["O'Neil"]
    assert suggest._gm_aliases('gm_aliases: "Say \\"Hi\\""\n') == ['Say "Hi"']
    assert suggest._gm_aliases("gm_aliases:\n  - 'O''Neil'\n  - \"Red # Hand\"\n") == ["O'Neil", "Red # Hand"]
    assert suggest._gm_aliases("gm_aliases: ['O''Neil']\n") == ["O'Neil"]
    owners = {suggest._key(a): "Lord Vane" for a in suggest._gm_aliases("gm_aliases: 'O''Neil'\n")}
    assert suggest.unmask_gm_aliases("[[Vane|O'Neil]]", owners) == "[[Vane]]"


def _heritage(tmp_path, name, eid, fm="type: heritage"):
    from mobrpg import node as _n
    p = tmp_path / f"Heritages/{name}.md"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(_n.write_node(f"---\n{fm}\n---\nBody\n", {"element_id": eid}),
                 encoding="utf-8")


def test_link_index_resolves_heritage_notes_for_prose_links(tmp_path):
    # review: a [[Hill Folk]] link in an NPC body must resolve on push, not
    # collapse to bare text, now that write links culture elements
    _heritage(tmp_path, "Hill Folk", "C")
    assert suggest.link_index(str(tmp_path)).get(suggest._key("Hill Folk")) == "C"


def test_heritages_never_shadow_push_notes_or_hide_new_entities(tmp_path):
    # review: a place-named culture must not take over [[Drageby]], and a new
    # faction sharing a heritage's name must still be created by suggest
    from mobrpg import node as _n
    loc = tmp_path / "Locations/Drageby.md"
    loc.parent.mkdir(parents=True)
    loc.write_text(_n.write_node("---\ntype: location\n---\nBody\n", {"element_id": "P"}),
                   encoding="utf-8")
    _heritage(tmp_path, "Drageby", "C")
    _heritage(tmp_path, "Hill Folk", "H")
    assert suggest.link_index(str(tmp_path))[suggest._key("Drageby")] == "P"
    idx, _linked, _submitted = suggest.node_index(str(tmp_path))
    assert suggest._key("Hill Folk") not in idx


# ---- #262: "The X" and "X" are two notes, not one folded key ----

def _linked_note(root, folder, stem, eid):
    from mobrpg import node
    (root / folder).mkdir(parents=True, exist_ok=True)
    nd = {"world_id": "", "external_ref": f"w:{folder}/{stem}", "element_id": eid,
          "element_kind": "LandFeature", "review_state": "accepted",
          "relationships": [], "languages": []}
    (root / folder / f"{stem}.md").write_text(
        "---\ntype: location\n" + node.emit_node(nd) + "---\nBody\n", encoding="utf-8")


def test_node_files_maps_exact_stems_and_flags_a_shared_key(tmp_path):
    _linked_note(tmp_path, "Locations", "The Woodland Ghost", "inn-id")
    _linked_note(tmp_path, "Locations", "Woodland Ghost", "creature-id")
    _linked_note(tmp_path, "Locations", "Lord Vane", "vane-id")
    by_file, ambiguous = suggest.node_files(str(tmp_path))
    assert by_file["The Woodland Ghost"] == "inn-id"
    assert by_file["Woodland Ghost"] == "creature-id"
    assert ambiguous == {suggest._key("Woodland Ghost")}
    # node_index must not let the last note win the shared key
    idx, _, _ = suggest.node_index(str(tmp_path))
    assert suggest._key("Woodland Ghost") not in idx
    assert idx[suggest._key("Lord Vane")] == "vane-id"


def test_partition_creates_a_note_whose_name_only_folds_to_a_linked_one():
    ents = [{"name": "Woodland Ghost"}, {"name": "The Woodland Ghost"}]
    by_key = {suggest._key("The Woodland Ghost"): "inn-id"}
    by_file = {"The Woodland Ghost": "inn-id"}
    net_new, linked, _ = suggest.partition_entities(ents, by_key, id_by_file=by_file)
    assert [e["name"] for e in net_new] == ["Woodland Ghost"]
    assert [e["name"] for e in linked] == ["The Woodland Ghost"]


def test_partition_matches_exact_stem_nfc_and_underscores():
    import unicodedata
    stem = unicodedata.normalize("NFD", "Róbert Vane")
    ents = [{"name": "Róbert Vane"}, {"name": "Marsh Hag"}]
    by_file = {stem: "r-id", "Marsh_Hag": "m-id"}
    _, linked, _ = suggest.partition_entities(ents, {}, id_by_file=by_file)
    assert len(linked) == 2


def _edge_ent(tmp_path, target):
    return {"path": str(tmp_path / "Characters/NPCs/Imogen_Bellamy.md"), "name": "Imogen Bellamy",
            "relationships": [{"target": target, "predicate": "knows", "desc": ""}]}


def test_edge_resolves_to_the_exact_file_not_the_folded_key(tmp_path):
    by_file = {"The Woodland Ghost": "inn-id", "Woodland Ghost": "creature-id"}
    ambiguous = {suggest._key("Woodland Ghost")}
    for target, want in (("[[The Woodland Ghost]]", "inn-id"), ("[[Woodland Ghost|the ghost]]", "creature-id")):
        items, skipped = suggest.relationship_items(
            _edge_ent(tmp_path, target), _map(), "e1", {}, set(), str(tmp_path), "w", "e1",
            id_by_file=by_file, ambiguous=ambiguous)
        assert want in json.dumps(items), (target, items, skipped)


def test_edge_by_folded_key_still_resolves_when_unambiguous(tmp_path):
    items, skipped = suggest.relationship_items(
        _edge_ent(tmp_path, "[[Vane]]"), _map(), "e1", {suggest._key("Lord Vane"): "vane-id"},
        set(), str(tmp_path), "w", "e1", id_by_file={"Lord Vane": "vane-id"}, ambiguous=set())
    assert "vane-id" in json.dumps(items)


def test_edge_by_ambiguous_folded_key_is_reported_not_guessed(tmp_path):
    by_file = {"The Woodland Ghost": "inn-id", "Woodland Ghost": "creature-id"}
    items, skipped = suggest.relationship_items(
        _edge_ent(tmp_path, "[[Lady Woodland Ghost]]"), _map(), "e1", {}, set(), str(tmp_path), "w", "e1",
        id_by_file=by_file, ambiguous={suggest._key("Woodland Ghost")})
    assert "inn-id" not in json.dumps(items) and "creature-id" not in json.dumps(items)
    assert any("ambiguous" in s for s in skipped)


def test_held_count_uses_exact_stem(tmp_path):
    ent = _edge_ent(tmp_path, "[[The Woodland Ghost]]")
    n = suggest.held_relationship_count(
        [ent], {}, {}, set(), id_by_file={"The Woodland Ghost": "inn-id"},
        ambiguous={suggest._key("Woodland Ghost")})
    assert n == 1
    n = suggest.held_relationship_count(
        [_edge_ent(tmp_path, "[[Lady Woodland Ghost]]")], {}, {}, set(),
        id_by_file={}, ambiguous={suggest._key("Woodland Ghost")})
    assert n == 0


def test_run_creates_the_creature_beside_a_linked_inn_and_reports_ambiguity(tmp_path, monkeypatch, capsys):
    _linked_note(tmp_path, "Locations", "The Woodland Ghost", "inn-id")
    (tmp_path / "Creatures").mkdir()
    (tmp_path / "Creatures/Woodland Ghost.md").write_text(
        "---\ntype: creature\n---\nA ghost.\n", encoding="utf-8")
    (tmp_path / "_meta").mkdir()
    import shutil
    # reuse an existing vault's map via the helper the other run tests use
    d = _two_npc_vault(tmp_path / "x")
    shutil.copy(d / "_meta/mobrpg-map.json", tmp_path / "_meta/mobrpg-map.json")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda m, p, **k: _empty_live())
    assert suggest.run(["w1", "--vault", str(tmp_path), "--out", str(tmp_path / "out")]) == 0
    batch = json.load(open(tmp_path / "out" / "suggest-batch-1.json"))
    created = [it["payload"]["name"] for it in batch["suggestions"]
               if it.get("operation") == "CreateElement" and it.get("externalRef")]
    assert "Woodland Ghost" in created


# ---- #262 round 2: the "already linked" edge, "pending", and kinds go by exact name too ----

def _pending_note(root, folder, stem, state="pending"):
    from mobrpg import node
    (root / folder).mkdir(parents=True, exist_ok=True)
    nd = {"world_id": "", "external_ref": f"w:{folder}/{stem}", "element_id": None,
          "element_kind": "LandFeature", "review_state": state,
          "relationships": [], "languages": []}
    (root / folder / f"{stem}.md").write_text(
        "---\ntype: location\n" + node.emit_node(nd) + "---\nBody\n", encoding="utf-8")


def test_a_pending_look_alike_does_not_hold_back_the_other_note(tmp_path):
    _pending_note(tmp_path, "Locations", "Woodland Ghost")
    _, _, submitted = suggest.node_index(str(tmp_path))
    ents = [{"name": "The Woodland Ghost"}, {"name": "Woodland Ghost"}]
    net_new, _, held = suggest.partition_entities(ents, {}, submitted)
    assert [e["name"] for e in net_new] == ["The Woodland Ghost"]
    assert [e["name"] for e in held] == ["Woodland Ghost"]


def test_an_old_folded_only_pending_key_still_holds_back(tmp_path):
    ents = [{"name": "Pending Loc"}, {"name": "New Loc"}]
    net_new, _, held = suggest.partition_entities(ents, {}, {suggest._key("Pending Loc")})
    assert [e["name"] for e in held] == ["Pending Loc"]


def test_an_old_folded_pending_key_two_notes_share_holds_back_neither_and_says_so():
    ents = [{"name": "The Woodland Ghost"}, {"name": "Woodland Ghost"}]
    notes = []
    net_new, _, held = suggest.partition_entities(
        ents, {}, {suggest._key("Woodland Ghost")}, ambiguous={suggest._key("Woodland Ghost")},
        notes=notes)
    assert len(net_new) == 2 and held == []
    assert notes and "ambiguous" in notes[0]


def test_an_edge_already_linked_on_one_look_alike_is_not_linked_on_the_other(tmp_path):
    from mobrpg import node
    (tmp_path / "Locations").mkdir()
    nd = {"world_id": "", "external_ref": "w:Locations/Woodland Ghost", "element_id": "cr-id",
          "element_kind": "LandFeature", "review_state": "accepted", "languages": [],
          "relationships": [{"predicate": "knows", "target": "[[Mist]]", "event_id": "ev1",
                             "review_state": "accepted"}]}
    (tmp_path / "Locations/Woodland Ghost.md").write_text(
        "---\ntype: location\n" + node.emit_node(nd) + "---\nB\n", encoding="utf-8")
    _, linked, _ = suggest.node_index(str(tmp_path))
    assert suggest._edge_linked(linked, set(), "Woodland Ghost", "knows", "[[Mist]]")[0]
    assert not suggest._edge_linked(linked, set(), "The Woodland Ghost", "knows", "[[Mist]]")[0]
    # the target may be spelt differently (folded) and still match the same subject
    assert suggest._edge_linked(linked, set(), "Woodland Ghost", "knows", "[[The Mist]]")[0]


def test_an_old_folded_only_triple_still_matches_unless_its_key_is_shared():
    k = suggest._key
    old = {(k("Woodland Ghost"), "knows", k("Mist"))}
    assert suggest._edge_linked(old, set(), "Woodland Ghost", "knows", "[[Mist]]") == (True, None)
    hit, note = suggest._edge_linked(old, {k("Woodland Ghost")}, "Woodland Ghost", "knows", "[[Mist]]")
    assert hit is False and "ambiguous" in note


def test_relationship_items_proposes_the_edge_and_reports_an_ambiguous_old_record(tmp_path):
    k = suggest._key
    old = {(k("Woodland Ghost"), "knows", k("Mist"))}
    ent = {"path": "x", "name": "Woodland Ghost",
           "relationships": [{"target": "Mist", "predicate": "knows", "desc": ""}]}
    items, skipped = suggest.relationship_items(
        ent, _map(), "e1", {k("Mist"): "mist-id"}, old, str(tmp_path), "w", "e1",
        ambiguous={k("Woodland Ghost")})
    assert "mist-id" in json.dumps(items)
    assert any("ambiguous" in s for s in skipped)


def test_node_kind_index_exact_name_first_and_a_shared_key_has_no_kind(tmp_path):
    from mobrpg import node
    for folder, stem, kind in (("Locations", "The Woodland Ghost", "LandFeature"),
                               ("Creatures", "Woodland Ghost", "Creature"),
                               ("Locations", "Lord Vane", "Person")):
        (tmp_path / folder).mkdir(exist_ok=True)
        nd = {"world_id": "", "external_ref": f"w:{stem}", "element_id": stem, "element_kind": kind,
              "review_state": "accepted", "relationships": [], "languages": []}
        (tmp_path / folder / f"{stem}.md").write_text(
            "---\ntype: x\n" + node.emit_node(nd) + "---\nB\n", encoding="utf-8")
    kinds = suggest.node_kind_index(str(tmp_path))
    assert suggest.kind_of(kinds, "The Woodland Ghost") == "LandFeature"
    assert suggest.kind_of(kinds, "[[Woodland Ghost]]") == "Creature"
    assert suggest.kind_of(kinds, "Lady Woodland Ghost") is None     # shared key: no kind
    assert suggest.kind_of(kinds, "Vane") == "Person"                # unshared fold still works


# ---- #262 round 3 ----

def test_edge_to_a_net_new_look_alike_does_not_resolve_to_the_linked_note(tmp_path):
    # inn linked, creature net-new, both share a key
    by_file = {"The Woodland Ghost": "inn-id"}
    ref_by_file = {"Woodland Ghost": "e2"}
    amb = {suggest._key("Woodland Ghost")}
    idx = {}                      # node_index leaves a shared key out
    for target, want, not_want in (("[[Woodland Ghost]]", "suggestion:e2", "inn-id"),
                                   ("[[The Woodland Ghost]]", "inn-id", "suggestion:e2")):
        items, skipped = suggest.relationship_items(
            _edge_ent(tmp_path, target), _map(), "e1", idx, set(), str(tmp_path), "w", "e1",
            ref_by_key={}, id_by_file=by_file, ambiguous=amb, ref_by_file=ref_by_file)
        blob = json.dumps(items)
        assert want in blob and not_want not in blob, (target, items)


def test_edge_is_matched_ignoring_case_when_one_note_has_that_name(tmp_path):
    items, _ = suggest.relationship_items(
        _edge_ent(tmp_path, "[[the woodland ghost]]"), _map(), "e1", {}, set(), str(tmp_path),
        "w", "e1", id_by_file={"The Woodland Ghost": "inn-id", "Woodland Ghost": "cr-id"},
        ambiguous={suggest._key("Woodland Ghost")})
    assert "inn-id" in json.dumps(items)


def test_a_shared_key_counts_unlinked_notes_too(tmp_path):
    _linked_note(tmp_path, "Locations", "The Woodland Ghost", "inn-id")
    (tmp_path / "Creatures").mkdir()
    (tmp_path / "Creatures/Woodland Ghost.md").write_text("---\ntype: creature\n---\nx\n", encoding="utf-8")
    by_file, ambiguous = suggest.node_files(str(tmp_path))
    assert by_file == {"The Woodland Ghost": "inn-id"}
    assert ambiguous == {suggest._key("Woodland Ghost")}
    idx, _, _ = suggest.node_index(str(tmp_path))
    assert suggest._key("Woodland Ghost") not in idx
    # prose links on push: [[Woodland Ghost]] must not become the inn
    from mobrpg import links
    out = links.rewrite_md_for_push("See [[Woodland Ghost]] and [[The Woodland Ghost]].",
                                    suggest.link_index(str(tmp_path)), "w1",
                                    id_by_file=by_file)
    assert "inn-id" in out and out.count("inn-id") == 1


def test_held_count_resolves_a_net_new_look_alike_by_exact_name(tmp_path):
    ent = _edge_ent(tmp_path, "[[Woodland Ghost]]")
    n = suggest.held_relationship_count(
        [ent], {}, {}, set(), id_by_file={"The Woodland Ghost": "inn-id"},
        ambiguous={suggest._key("Woodland Ghost")}, ref_by_file={"Woodland Ghost": "e2"})
    assert n == 1


def test_match_node_does_not_stamp_a_look_alike_with_the_linked_notes_edge():
    node = {"element_id": "bob",
            "relationships": [{"predicate": "part_of", "target": "[[Woodland Ghost]]"}]}
    structural = {("bob", "Link", "inn-id"): "rel-1"}
    from mobrpg.commands import rel_baseline as rb
    eids, reviews = rb.match_node(
        node, {}, structural, {}, _map(), id_by_file={"The Woodland Ghost": "inn-id"},
        ambiguous={suggest._key("Woodland Ghost")})
    assert eids == {}
    assert reviews and "ambiguous" in reviews[0]


def _knows_two(tmp_path):
    return {"path": str(tmp_path / "Characters/NPCs/Bob.md"), "name": "Bob",
            "relationships": [{"target": "The Woodland Ghost", "predicate": "knows", "desc": ""},
                              {"target": "Woodland Ghost", "predicate": "knows", "desc": ""}]}


def _event_refs(items):
    return [i["externalRef"] for i in items if i.get("externalRef", "").startswith("w:rel/")]


def test_two_look_alike_targets_on_one_note_get_distinct_event_refs(tmp_path):
    by_file = {"The Woodland Ghost": "inn-id", "Woodland Ghost": "cr-id"}
    amb = {suggest._key("Woodland Ghost")}
    items, _ = suggest.relationship_items(
        _knows_two(tmp_path), _map(), "e1", {}, set(), str(tmp_path), "w", "e1",
        id_by_file=by_file, ambiguous=amb)
    refs = _event_refs(items)
    assert len(refs) == 2 and len(set(refs)) == 2
    # the first-listed target keeps the folded ref every earlier push used
    assert refs[0].endswith("/knows/woodlandghost")


def test_a_single_target_keeps_its_old_event_ref(tmp_path):
    ent = _knows_two(tmp_path)
    ent["relationships"] = ent["relationships"][1:]
    items, _ = suggest.relationship_items(
        ent, _map(), "e1", {suggest._key("Woodland Ghost"): "cr-id"}, set(), str(tmp_path), "w", "e1")
    assert _event_refs(items)[0].endswith("/knows/woodlandghost")


def test_a_note_named_like_a_linked_notes_alias_is_still_held(tmp_path):
    (tmp_path / "Characters/NPCs").mkdir(parents=True)
    from mobrpg import node
    nd = {"world_id": "", "external_ref": "w:Characters/NPCs/Vane", "element_id": "vane-id",
          "element_kind": "Person", "review_state": "accepted", "relationships": [], "languages": []}
    (tmp_path / "Characters/NPCs/Vane.md").write_text(
        "---\ntype: npc\naliases: [Count Vane]\n" + node.emit_node(nd) + "---\nB\n", encoding="utf-8")
    aliases = suggest.linked_aliases(str(tmp_path))
    by_file, _ = suggest.node_files(str(tmp_path))
    notes = []
    net_new, linked, _ = suggest.partition_entities(
        [{"name": "Count Vane"}, {"name": "Brand New"}], {}, set(), by_file,
        notes=notes, alias_owner=aliases)
    assert [e["name"] for e in net_new] == ["Brand New"]
    assert [e["name"] for e in linked] == ["Count Vane"]
    assert notes and "alias" in notes[0] and "Vane" in notes[0]


def test_run_look_alikes_end_to_end(tmp_path, monkeypatch, capsys):
    import shutil
    d = _two_npc_vault(tmp_path / "base")
    root = tmp_path / "v"
    (root / "_meta").mkdir(parents=True)
    shutil.copy(d / "_meta/mobrpg-map.json", root / "_meta/mobrpg-map.json")
    _linked_note(root, "Locations", "The Woodland Ghost", "inn-id")
    _linked_note(root, "Locations", "Old Oak", "oak1-id")
    _linked_note(root, "Locations", "The Old Oak", "oak2-id")
    (root / "Creatures").mkdir()
    (root / "Creatures/Woodland Ghost.md").write_text(
        "---\ntype: creature\n---\nA ghost.\n", encoding="utf-8")
    (root / "Characters/NPCs").mkdir(parents=True)
    (root / "Characters/NPCs/Bob.md").write_text(
        '---\ntype: npc\noccupation: "Escort"\ngender: Male\nrelationships:\n'
        '  - target: "[[The Woodland Ghost]]"\n    type: knows\n'
        '  - target: "[[Woodland Ghost]]"\n    type: knows\n'
        '  - target: "[[Lady Old Oak]]"\n    type: knows\n---\nBob.\n', encoding="utf-8")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda m, p, **k: _empty_live())
    assert suggest.run(["w1", "--vault", str(root), "--out", str(tmp_path / "out")]) == 0
    out = capsys.readouterr().out
    batch = json.load(open(tmp_path / "out" / "suggest-batch-1.json"))
    sugg = batch["suggestions"]
    created = {it["payload"]["name"]: it.get("externalRef") for it in sugg
               if it.get("operation") == "CreateElement" and it["payload"].get("name")}
    assert "Woodland Ghost" in created and "Bob" in created
    targets = [it["payload"]["targetRef"] for it in sugg if it.get("operation") == "AddRelation"]
    sources = [it["payload"]["sourceRef"] for it in sugg if it.get("operation") == "AddRelation"]
    ends = targets + sources
    assert "inn-id" in ends
    assert any(e.startswith("suggestion:") for e in ends)
    assert "oak1-id" not in ends and "oak2-id" not in ends          # ambiguous: neither
    assert any("ambiguous" in l and "Lady Old Oak" in l for l in out.splitlines() if "[note]" in l)
    refs = [it["externalRef"] for it in sugg if "/rel/" in it.get("externalRef", "") or ":rel/" in it.get("externalRef", "")]
    assert len(refs) == len(set(refs)) == 2


# ---- #262 round 4 ----

def _alias_vault(tmp_path):
    from mobrpg import node
    (tmp_path / "Characters/NPCs").mkdir(parents=True)
    nd = {"world_id": "", "external_ref": "w:Characters/NPCs/Vane", "element_id": "vane-id",
          "element_kind": "Person", "review_state": "accepted", "relationships": [], "languages": []}
    (tmp_path / "Characters/NPCs/Vane.md").write_text(
        "---\ntype: npc\naliases: [Count Vane]\n" + node.emit_node(nd) + "---\nB\n", encoding="utf-8")
    return suggest.node_files(str(tmp_path)), suggest.linked_aliases(str(tmp_path))


@pytest.mark.parametrize("stub", ["Count Vane", "count vane", "The Count Vane", "Count_Vane"])
def test_a_note_matching_a_linked_notes_alias_is_held(tmp_path, stub):
    # Same width as before #262: alias exact, other case, or folded key. The one
    # thing a fold must NOT hold is a note whose key is another NOTE's name key
    # (the inn and the creature) — that is in `ambiguous` and stays net-new.
    (by_file, amb), aliases = _alias_vault(tmp_path)
    notes = []
    net_new, linked, _ = suggest.partition_entities(
        [{"name": stub}], {}, set(), by_file, amb, notes, aliases)
    assert net_new == [] and [e["name"] for e in linked] == [stub]
    assert notes and "alias" in notes[0]


def test_the_inn_and_creature_pair_is_still_created_beside_aliases(tmp_path):
    (by_file, _), aliases = _alias_vault(tmp_path)
    by_file["The Woodland Ghost"] = "inn-id"
    amb = {suggest._key("Woodland Ghost")}
    net_new, linked, _ = suggest.partition_entities(
        [{"name": "Woodland Ghost"}], {}, set(), by_file, amb, [], aliases)
    assert [e["name"] for e in net_new] == ["Woodland Ghost"]


def _live_vane_run(tmp_path, monkeypatch, capsys):
    import shutil
    d = _two_npc_vault(tmp_path / "base")
    root = tmp_path / "v"
    (root / "_meta").mkdir(parents=True)
    shutil.copy(d / "_meta/mobrpg-map.json", root / "_meta/mobrpg-map.json")
    _linked_note(root, "Characters/NPCs", "Vane", "vane-id")
    (root / "Characters/NPCs/Lord Vane.md").write_text(
        '---\ntype: npc\noccupation: "Lord"\ngender: Male\n---\nLord.\n', encoding="utf-8")
    (root / "Characters/NPCs/Bob.md").write_text(
        '---\ntype: npc\noccupation: "Escort"\ngender: Male\nrelationships:\n'
        '  - target: "[[Lord Vane]]"\n    type: knows\n---\nBob.\n', encoding="utf-8")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda m, p, **k: (
        {"content": [{"id": "vane-id", "name": "Lord Vane"}], "page": {"totalPages": 1}}
        if p.endswith("/person") else _empty_live()))
    assert suggest.run(["w1", "--vault", str(root), "--out", str(tmp_path / "out")]) == 0
    return capsys.readouterr().out, json.load(open(tmp_path / "out" / "suggest-batch-1.json"))


def test_run_names_the_note_that_already_links_a_held_look_alike(tmp_path, monkeypatch, capsys):
    out, _ = _live_vane_run(tmp_path, monkeypatch, capsys)
    held = [l for l in out.splitlines() if "already linked by another note" in l]
    assert held and "Lord Vane (linked by Vane)" in held[0] and "alias" in held[0]
    assert "adopt" not in held[0].split("—")[0]


def test_an_edge_to_a_held_look_alike_uses_its_live_id(tmp_path, monkeypatch, capsys):
    out, batch = _live_vane_run(tmp_path, monkeypatch, capsys)
    assert "link the exact note name" not in out
    rels = [i for i in batch["suggestions"] if i.get("operation") == "AddRelation"]
    assert any("vane-id" in (r["payload"]["targetRef"], r["payload"]["sourceRef"]) for r in rels)


# ---- final fix pass ----

def _ashworth_run(tmp_path, monkeypatch, capsys, live_name="Lord Ashworth"):
    import shutil
    d = _two_npc_vault(tmp_path / "base")
    root = tmp_path / "v"
    (root / "_meta").mkdir(parents=True)
    shutil.copy(d / "_meta/mobrpg-map.json", root / "_meta/mobrpg-map.json")
    _linked_note(root, "Characters/NPCs", "Lord Ashworth", "lord-id")
    (root / "Characters/NPCs/Lady Ashworth.md").write_text(
        '---\ntype: npc\noccupation: "Lady"\ngender: Female\n---\nLady.\n', encoding="utf-8")
    (root / "Characters/NPCs/Betty.md").write_text(
        '---\ntype: npc\noccupation: "Maid"\ngender: Female\nrelationships:\n'
        '  - target: "[[Lady Ashworth]]"\n    type: knows\n---\nBetty.\n', encoding="utf-8")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda m, p, **k: (
        {"content": [{"id": "lord-id", "name": live_name}], "page": {"totalPages": 1}}
        if p.endswith("/person") else _empty_live()))
    assert suggest.run(["w1", "--vault", str(root), "--out", str(tmp_path / "out")]) == 0
    return capsys.readouterr().out, json.load(open(tmp_path / "out" / "suggest-batch-1.json"))


def _refs_of(batch):
    return [r["payload"][k] for r in batch["suggestions"] if r.get("operation") == "AddRelation"
            for k in ("sourceRef", "targetRef")]


def _created(batch):
    return [i["payload"]["name"] for i in batch["suggestions"]
            if i.get("operation") == "CreateElement" and i["payload"].get("name")]


def test_a_new_lady_is_created_beside_a_linked_and_live_lord(tmp_path, monkeypatch, capsys):
    out, batch = _ashworth_run(tmp_path, monkeypatch, capsys)
    assert "Lady Ashworth" in _created(batch)
    ends = _refs_of(batch)
    assert "lord-id" not in ends                       # her edge goes to her own ref
    assert any(e.startswith("suggestion:e") for e in ends)
    assert any("Lady Ashworth" in l and "almost the same name" in l and "Lord Ashworth" in l
               for l in out.splitlines() if "[note]" in l)
    assert "[held]" not in out or "Lady Ashworth" not in out.split("[held]")[1]


def test_a_new_note_matching_an_unowned_live_element_by_fold_only_is_held(tmp_path, monkeypatch, capsys):
    import shutil
    d = _two_npc_vault(tmp_path / "base")
    root = tmp_path / "v"
    (root / "_meta").mkdir(parents=True)
    shutil.copy(d / "_meta/mobrpg-map.json", root / "_meta/mobrpg-map.json")
    (root / "Characters/NPCs").mkdir(parents=True)
    (root / "Characters/NPCs/Lady Ashworth.md").write_text(
        '---\ntype: npc\noccupation: "Lady"\ngender: Female\n---\nLady.\n', encoding="utf-8")
    (root / "Characters/NPCs/Betty.md").write_text(
        '---\ntype: npc\noccupation: "Maid"\ngender: Female\nrelationships:\n'
        '  - target: "[[Lady Ashworth]]"\n    type: knows\n---\nBetty.\n', encoding="utf-8")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda m, p, **k: (
        {"content": [{"id": "x-id", "name": "Ashworth"}], "page": {"totalPages": 1}}
        if p.endswith("/person") else _empty_live()))
    assert suggest.run(["w1", "--vault", str(root), "--out", str(tmp_path / "out")]) == 0
    out = capsys.readouterr().out
    batch = json.load(open(tmp_path / "out" / "suggest-batch-1.json"))
    assert "Lady Ashworth" not in _created(batch) and "x-id" not in _refs_of(batch)
    held = [l for l in out.splitlines() if "[held]" in l and "Lady Ashworth" in l]
    assert held and "only once" in held[0] and "adopt" in held[0]
    assert any("Betty" in l and "held" in l for l in out.splitlines() if "[note]" in l)


def test_a_new_creature_is_created_beside_a_linked_and_live_inn(tmp_path, monkeypatch, capsys):
    import shutil
    d = _two_npc_vault(tmp_path / "base")
    root = tmp_path / "v"
    (root / "_meta").mkdir(parents=True)
    shutil.copy(d / "_meta/mobrpg-map.json", root / "_meta/mobrpg-map.json")
    _linked_note(root, "Locations", "The Woodland Ghost", "inn-id")
    (root / "Creatures").mkdir()
    (root / "Creatures/Woodland Ghost.md").write_text("---\ntype: creature\n---\nA ghost.\n", encoding="utf-8")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda m, p, **k: (
        {"content": [{"id": "inn-id", "name": "The Woodland Ghost"}], "page": {"totalPages": 1}}))
    assert suggest.run(["w1", "--vault", str(root), "--out", str(tmp_path / "out")]) == 0
    batch = json.load(open(tmp_path / "out" / "suggest-batch-1.json"))
    assert "Woodland Ghost" in _created(batch)


def test_a_look_alike_pair_linked_to_each_other_keeps_each_ones_kind(tmp_path):
    ent = {"path": str(tmp_path / "Characters/NPCs/The_Woodland_Ghost.md"), "name": "The Woodland Ghost",
           "relationships": [{"target": "Woodland Ghost", "predicate": "member_of", "desc": ""}]}
    kinds = {("=", "The Woodland Ghost"): "Person", ("=", "Woodland Ghost"): "Organization"}
    items, skipped = suggest.relationship_items(
        ent, _map(), "e1", {}, set(), str(tmp_path), "w", "e1", kind_by_key=kinds,
        id_by_file={"The Woodland Ghost": "a-id", "Woodland Ghost": "b-id"},
        ambiguous={suggest._key("Woodland Ghost")})
    assert '"eventType": "Membership"' in json.dumps(items), skipped


def test_a_name_that_is_a_new_note_exactly_beats_a_linked_note_in_other_case():
    tid, ref, amb = suggest._resolve_edge("the vane", suggest._key("the vane"), {}, {"The Vane": "vane-id"},
                                          {}, {"the vane": "e2"}, set())
    assert (tid, ref, amb) == (None, "e2", False)
    # no exact match anywhere: the other-case linked note still answers
    tid, ref, amb = suggest._resolve_edge("THE VANE", suggest._key("the vane"), {}, {"The Vane": "vane-id"},
                                          {}, {}, set())
    assert tid == "vane-id"


def test_two_spellings_of_one_note_keep_the_event_ref_they_had(tmp_path):
    ent = {"path": str(tmp_path / "Characters/NPCs/Bob.md"), "name": "Bob",
           "relationships": [{"target": "Lord Brannoch", "predicate": "knows", "desc": ""},
                             {"target": "brannoch", "predicate": "knows", "desc": ""}]}
    items, _ = suggest.relationship_items(
        ent, _map(), "e1", {suggest._key("Lord Brannoch"): "b-id"}, set(), str(tmp_path), "w", "e1",
        id_by_file={"Lord Brannoch": "b-id"})
    refs = _event_refs(items)
    assert len(refs) == 2 and refs[0] == refs[1] and "~" not in refs[1]


def test_underscore_twins_are_named_not_dropped(tmp_path, monkeypatch, capsys):
    import shutil
    d = _two_npc_vault(tmp_path / "base")
    root = tmp_path / "v"
    (root / "_meta").mkdir(parents=True)
    shutil.copy(d / "_meta/mobrpg-map.json", root / "_meta/mobrpg-map.json")
    _linked_note(root, "Locations", "Black Gate", "gate-id")
    (root / "Locations/Black_Gate.md").write_text("---\ntype: location\n---\nAnother.\n", encoding="utf-8")
    monkeypatch.setattr(suggest, "discover_race_id", lambda w, t: "race-h")
    monkeypatch.setattr(client, "get_access_token", lambda: "tok")
    monkeypatch.setattr(client, "_request", lambda m, p, **k: _empty_live())
    suggest.run(["w1", "--vault", str(root), "--out", str(tmp_path / "out")])
    out = capsys.readouterr().out
    assert any("Black" in l and "underscore" in l for l in out.splitlines()), out


# A name with no Latin letters or digits, or only stop words, folds to "": never a folded match.
def _one_alias_vault(tmp_path, name, alias):
    (tmp_path / "Characters/NPCs").mkdir(parents=True)
    from mobrpg import node
    nd = {"world_id": "", "external_ref": f"w:Characters/NPCs/{name}", "element_id": "vane-id",
          "element_kind": "Person", "review_state": "accepted", "relationships": [], "languages": []}
    (tmp_path / f"Characters/NPCs/{name}.md").write_text(
        f"---\ntype: npc\naliases: [{alias}]\n" + node.emit_node(nd) + "---\nB\n", encoding="utf-8")
    return str(tmp_path)


@pytest.mark.parametrize("new_name,alias", [("龍", "伯爵"), ("The Lord", "Lady"), ("伯爵", "龍")])
def test_a_new_note_with_no_folded_key_is_not_filed_as_an_aliases_owner(tmp_path, new_name, alias):
    v = _one_alias_vault(tmp_path, "Vane", alias)
    aliases = suggest.linked_aliases(v)
    by_file, ambiguous = suggest.node_files(v)
    net_new, linked, _ = suggest.partition_entities(
        [{"name": new_name}], {}, set(), by_file, ambiguous, alias_owner=aliases)
    assert [e["name"] for e in net_new] == [new_name] and linked == []
    # and the same without the file table, where the folded key decides
    idx, _l, _s = suggest.node_index(v)
    assert "" not in idx
    net_new, linked, _ = suggest.partition_entities([{"name": new_name}], idx, set(), alias_owner=aliases)
    assert [e["name"] for e in net_new] == [new_name] and linked == []


def test_an_empty_folded_key_resolves_no_edge_target():
    assert suggest._resolve_edge("[[龍]]", "", {"": "wrong-id"}, {"Vane": "v"}, {"": "e1"}, {}, set()) == (None, None, False)
    assert suggest._resolve_edge("[[The Lord]]", "", {"": "wrong-id"}, None, {"": "e1"}, None, set()) == (None, None, False)
    assert suggest._alias_owner_of("龍", {}, {"": "Vane"}, set()) is None
    assert suggest.kind_of({"": "Person"}, "龍") is None


def test_notes_and_aliases_with_no_folded_key_are_not_stored_under_the_empty_key(tmp_path):
    v = _one_alias_vault(tmp_path, "龍", "伯爵")
    idx, linked, _ = suggest.node_index(v)
    assert "" not in idx and "" not in suggest.link_index(v) and "" not in suggest.node_kind_index(v)
    assert not any(t[-1] == "" for t in linked)
