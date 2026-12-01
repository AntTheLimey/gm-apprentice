"""mobrpg pull — import a mobRPG world into a structured JSON extract.

Ported from the prototype's etl_extract.py: pulls every entity + event, resolves
relationships (direct Link/Parent/Child/Spouse relations and `event`
join-entities), converts HTML descriptions
to markdown, and emits one JSON record per entity — the input to `mobrpg write`.
"""

from __future__ import annotations

import argparse
import json
import re
import sys

from mobrpg import client
from mobrpg import md as _md

# mobRPG eventType (7-enum) → gm-apprentice relationship predicate.
EVENTTYPE_TO_PREDICATE = {
    "Membership": "member_of",
    "Leadership": "leads",
    "Employ": "employs",
    "Reign": "owns",
    "War": "enemy_of",
    "Score": "participated_in",
}


def generic_predicate(name: str, subject: str) -> str | None:
    """The predicate a Generic event carries in its name.

    A Generic event's type says nothing; mobRPG names it "Subject, verb
    Object" and `suggest` pushes the vault predicate as that verb ("Agata,
    knows Harsha"). Only a verb in the controlled vocabulary counts: the old
    fallback, `associated_with`, is not in it, and an edge carrying it made
    `pull-canon --baseline` stop on the first such note."""
    from mobrpg.commands import map_cmd   # lazy, as map_cmd reads the ontology
    rest = role_from_event_name(name, subject) or ""
    verb = rest.split(" ", 1)[0]
    return verb if verb in map_cmd.ONTOLOGY_PREDICATES else None

KINDS = ["person", "organization", "political", "landfeature", "item",
         "creature", "culture", "race", "event"]
# Classifier `/type` endpoints. Traversed for the extract's `types` section, so
# a standalone/new type with no vault content (e.g. a new creature type) is
# still visible to a "what's new" report — and indexed in step 1 so an
# `Attribute` relation pointing at one resolves back to a name.
#
# The index set and the step-2 skip set must be the SAME list: a kind indexed
# but not skipped gets emitted as if it were an entity, and a kind skipped but
# not indexed drops the classifier with no warning. `creature/type` was in this
# list but missing from the (now removed) narrower index set, so every creature
# lost its type.
#
# landfeature/item have NO `/type` endpoint — their types live on the elements —
# so they are excluded here.
TYPE_KINDS = ["creature/type", "organization/type", "political/type"]


def _list_all(world: str, kind: str, token: str) -> list:
    """Every row of one kind, following `totalPages`.

    Tolerates only the documented empty-body case (surfaced as ValueError),
    which is how this API reports a kind holding no elements. An `ApiError`
    propagates: this list is what the extract is built from, so swallowing a
    failure here writes a successful-looking extract with the kind's entities
    missing — indistinguishable from canon genuinely not having any.

    Paged for the same reason `map_cmd._fetch_all` is: a single `size=500` read
    silently dropped everything past the first page.
    """
    out: list = []
    page = 0
    while True:
        try:
            r = client._request("GET", f"/world/{world}/{kind}", token=token,
                                query={"page": page, "size": 200})
        except ValueError:
            break                                    # empty body == no rows of this kind
        rows = r.get("content", []) if isinstance(r, dict) else (
            r if isinstance(r, list) else [])
        out.extend(x for x in rows if isinstance(x, dict))
        if not isinstance(r, dict):
            break                                    # a bare list is unpaged
        total = (r.get("page") or {}).get("totalPages", 1)
        if page >= total - 1:
            break
        page += 1
    return out


def live_element_ids(world: str, token: str) -> set:
    """Every element id currently live in the world, across all entity kinds.

    Deliberately STRICT where `_list_all` is fail-soft: it follows `totalPages`
    and lets `ApiError` propagate. A caller deciding which vault notes to flag
    `deleted` cannot tell a truncated or failed read apart from "canon deleted
    everything", so a short answer must be an exception, not a smaller set.

    The one tolerated case is a kind whose endpoint answers with an empty or
    non-JSON body (surfaced as ValueError). That is how this API reports a kind
    holding no elements — the Space world's `/race` does it — and treating it as
    a failure would abort every run. It contributes no ids, which is the truth.
    """
    ids: set = set()
    for kind in KINDS:
        page = 0
        while True:
            try:
                r = client._request("GET", f"/world/{world}/{kind}", token=token,
                                    query={"page": page, "size": 200})
            except ValueError:
                break                                    # empty body == no rows of this kind
            rows = r.get("content", []) if isinstance(r, dict) else (
                r if isinstance(r, list) else [])
            ids.update(it["id"] for it in rows if isinstance(it, dict) and it.get("id"))
            if not isinstance(r, dict):
                break                                    # a bare list is unpaged
            total = (r.get("page") or {}).get("totalPages", 1)
            if page >= total - 1:
                break
            page += 1
    return ids


def _get_one(world: str, kind: str, eid: str, token: str) -> dict:
    """One element in full.

    Same contract as `_list_all`: only the empty-body ValueError is tolerated.
    A swallowed `ApiError` used to yield `{}`, and the caller then wrote an
    entity with empty descriptions, notes, classifiers, and relationships —
    a corrupted extract that reports success and, pulled into the vault, reads
    as "canon says this entity is blank".
    """
    try:
        return client._request("GET", f"/world/{world}/{kind}/{eid}", token=token) or {}
    except ValueError:
        return {}


def html_to_md(html: str | None) -> str:
    """HTML→markdown for mobRPG's WYSIWYG output. Delegates to the shared GFM
    converter (tables/lists/links) so pull is the inverse of the push conversion."""
    return _md.html_to_md(html)


PLACE_KINDS = ("political", "landfeature")


def structural_edge(rel: dict, kind_of: dict) -> tuple[str, str, str] | None:
    """One direct mobRPG relation as `(holder, predicate, target)`: the vault
    edge it states, written on the note that holds it (#358).

    mobRPG writes a `Link` container-first (source holds target), the reverse
    of how the vault authors the same fact ("X part_of Y"), so the edge lands
    on the contained end. The predicates are the ones `suggest` maps back to a
    `Link`, so a pulled edge and a pushed one are the same row upstream. A
    place holding a person, creature, item or organisation is `located_at`;
    every other holding (place in place, organisation in organisation,
    anything in a culture) is `part_of`. `Parent` is source parent of target,
    as `suggest` pushes `parent_of`; `Child` is its reverse, which the backend
    writes beside every `Parent`.

    A Link carries no verb, so a `borders` Link (which `suggest` pushes
    unswapped) reads back as containment, and a `headquartered_at` as
    `located_at`: both round-trip to the same upstream row, but the vault word
    is pull's best reading, not canon's. Returns None for a classifier (`Attribute`),
    an event's participant link, or an end that is not a pulled entity.
    """
    t, s, d = rel.get("type"), rel.get("sourceId"), rel.get("targetId")
    if s not in kind_of or d not in kind_of or s == d:
        return None
    if t == "Link":
        pred = ("located_at" if kind_of[s] in PLACE_KINDS and kind_of[d] not in PLACE_KINDS
                and kind_of[d] != "culture" else "part_of")
        return d, pred, s
    if t == "Parent":
        return s, "parent_of", d
    if t == "Child":
        return d, "parent_of", s
    if t == "Spouse":
        return min(s, d), "spouse_of", max(s, d)
    return None


def role_from_event_name(name: str, subject: str) -> str | None:
    if not name:
        return None
    if subject and name.startswith(subject):
        rest = name[len(subject):].lstrip(" ,")
        return rest or None
    return name.split(",", 1)[1].strip() if "," in name else None


def extract(world: str, token: str) -> dict:
    # 1. index every entity (light list pass) — includes classifier types
    index: dict[str, dict] = {}
    for kind in KINDS + TYPE_KINDS:
        for it in _list_all(world, kind, token):
            if it.get("id"):
                index[it["id"]] = {"id": it["id"], "kind": kind,
                                   "name": _md.fix_c1(it.get("name") or it.get("title") or "?")}

    # 2. build entity records with full descriptions (skip events + classifiers)
    records: dict[str, dict] = {}
    for eid, meta in index.items():
        if meta["kind"] in ("event", *TYPE_KINDS):
            continue
        full = _get_one(world, meta["kind"], eid, token)
        records[eid] = {
            "id": eid, "kind": meta["kind"], "name": meta["name"],
            "altNames": [_md.fix_c1(a) for a in full.get("altNames") or []],
            "body_md": html_to_md(full.get("description")),
            "notes_public": [], "notes_gm": [],
            "classifiers": [], "relationships": [],
        }
        for note in (full.get("notes") or []):
            md = html_to_md(note.get("note"))
            if not md:
                continue
            bucket = "notes_gm" if note.get("hidden") else "notes_public"
            records[eid][bucket].append(md)
        for rel in (full.get("relations") or []):
            if rel.get("type") == "Attribute":
                other = rel["targetId"] if rel.get("sourceId") == eid else rel.get("sourceId")
                t = index.get(other)
                if t:
                    records[eid]["classifiers"].append({"kind": t["kind"], "name": t["name"]})
        for sub in (full.get("landFeatureTypes") or []):
            records[eid]["classifiers"].append({"kind": "landfeature/subType", "name": sub})

    # 2b. direct relations (#358). The element body leaves out Link, Parent,
    # Child and Spouse rows, so each element's /relation list is read. A row is
    # seen from both ends, and the backend writes a Child beside each Parent and
    # a Spouse from each side, so edges are kept once per (holder, predicate,
    # target). A failed read raises: a short list would write a vault that says
    # canon records no relationship where it was never read.
    from mobrpg.commands import rel_baseline   # it imports this module
    kind_of = {eid: r["kind"] for eid, r in records.items()}
    rows: dict = {}
    for eid, rec in records.items():
        for rel in rel_baseline._get_relations(world, rec["kind"], eid, token):
            rows.setdefault(rel.get("id") or id(rel), rel)
    tally: dict[str, list] = {}
    kept: set = set()
    # Parent before Child: both rows state one fact, and the kept edge records
    # its row's type, which should be the one `parent_of` resolves to.
    order = {"Parent": 0, "Child": 1}
    for rel in sorted(rows.values(), key=lambda r: order.get(r.get("type"), 0)):
        t = rel.get("type")
        if t == "Attribute":
            continue                                 # classifiers, read in step 2
        if t == "Link" and index.get(rel.get("sourceId"), {}).get("kind") == "event":
            continue                                 # an event's participant: step 3
        if t == "Link" and index.get(rel.get("targetId"), {}).get("kind") == "event":
            continue
        n = tally.setdefault(t or "?", [0, 0])
        n[0] += 1
        edge = structural_edge(rel, kind_of)
        if not edge or edge in kept:
            continue
        kept.add(edge)
        n[1] += 1
        holder, pred, target = edge
        records[holder]["relationships"].append(
            {"target": records[target]["name"], "targetId": target,
             "targetKind": kind_of[target], "predicate": pred, "eventType": t,
             "eventId": rel.get("id"), "role": None})

    # 3. resolve events → relationships on participants. The subject (the
    # first person end, else the first end) takes an edge to EVERY other end:
    # an event naming a leader, his company and its security arm is two facts.
    events_out = []
    ev_tally = [0, 0, 0]
    unmapped: list = []
    for eid, meta in index.items():
        if meta["kind"] != "event":
            continue
        ev = _get_one(world, "event", eid, token)
        et = ev.get("eventType")
        ends = [(r["targetId"] if r.get("sourceId") == eid else r.get("sourceId"))
                for r in (ev.get("relations") or []) if r.get("type") == "Link"]
        ends = list(dict.fromkeys(e for e in ends if e in records))
        nm = _md.fix_c1(ev.get("name") or "")   # as entity names are, so they match
        if et in EVENTTYPE_TO_PREDICATE:
            subj = next((e for e in ends if records[e]["kind"] == "person"),
                        ends[0] if ends else None)
        else:
            # A Generic event names its subject first ("Agata, knows Harsha");
            # the subject may be any kind and any position in the relation
            # list, so the name decides, and the longest prefix wins ("Ada" vs
            # "Ada Marsh"). No end opening the name, or two ends tying for it
            # ("Alex, knows Alex"): reported, not guessed.
            named = sorted((e for e in ends if nm.startswith(records[e]["name"] + ",")),
                           key=lambda e: -len(records[e]["name"]))
            tied = len(named) > 1 and len(records[named[0]]["name"]) == len(records[named[1]]["name"])
            subj = named[0] if named and not tied else None
        objs = [e for e in ends if e != subj] if subj else []
        obj = objs[0] if objs else None
        role = role_from_event_name(nm, records[subj]["name"] if subj else "")
        predicate = EVENTTYPE_TO_PREDICATE.get(et) or generic_predicate(
            nm, records[subj]["name"] if subj else "")
        if et not in EVENTTYPE_TO_PREDICATE:
            role = None      # "knows Harsha" is the verb, not a role or an occupation
        events_out.append({"id": eid, "name": ev.get("name"), "eventType": et,
                           "title": ev.get("title"), "predicate": predicate,
                           "subject": records[subj]["name"] if subj else None,
                           "object": records[obj]["name"] if obj else None,
                           "objects": [records[o]["name"] for o in objs], "role": role})
        ev_tally[0] += 1
        if len(ends) > 1 and (not subj or not predicate):
            # No vocabulary verb to write it as: reported, not guessed.
            unmapped.append(ev.get("name") or eid)
            continue
        for obj in objs:
            pred = predicate
            if et == "Employ" and records[obj]["kind"] in PLACE_KINDS:
                pred = "located_at"
            # targetId/eventId let `write` link the right note when two
            # elements share a name, and stamp the edge as already upstream.
            records[subj]["relationships"].append(
                {"target": records[obj]["name"], "targetId": obj,
                 "targetKind": records[obj]["kind"],
                 "predicate": pred, "eventType": et, "eventId": eid, "role": role})
            ev_tally[1] += 1
        if len(ends) < 2:
            ev_tally[2] += 1                         # one pulled end: no edge to write

    # 4. classifier types (bound or not) from the /type endpoints — so a
    # standalone/new type unreferenced by any entity is still surfaced.
    types_out: dict[str, list] = {}
    for kind in TYPE_KINDS:
        types_out[kind] = [{"id": it["id"], "name": it.get("name") or it.get("title") or "?"}
                           for it in _list_all(world, kind, token) if it.get("id")]

    return {"worldId": world, "entities": list(records.values()), "events": events_out,
            "types": types_out,
            "relations": {**{t: {"read": r, "kept": k} for t, (r, k) in sorted(tally.items())},
                          "Event": {"read": ev_tally[0], "kept": ev_tally[1],
                                    "no_edge": ev_tally[2], "unmapped": unmapped}},
            "counts": {k: sum(1 for r in records.values() if r["kind"] == k)
                       for k in KINDS if k != "event"}}


def run(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(
        prog="mobrpg pull",
        description="Import a mobRPG world into a structured JSON extract.")
    ap.add_argument("world", help="mobRPG worldId")
    ap.add_argument("--out", default="extract.json",
                    help="output JSON path (default: extract.json)")
    args = ap.parse_args(argv)

    token = client.get_access_token()
    try:
        client.whoami(token)  # fail fast on bad auth / no connectivity
        result = extract(args.world, token)
    except client.ApiError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)
    n_types = sum(len(v) for v in result.get("types", {}).values())
    print(f"wrote {args.out}: {len(result['entities'])} entities, "
          f"{len(result['events'])} events, {n_types} classifier types")
    print("counts:", result["counts"])
    print("types:", {k: len(v) for k, v in result.get("types", {}).items()})
    # Read beside kept, so a shortfall shows (#358). A direct relation is read
    # from both ends and Parent/Child or Spouse come in reciprocal pairs, so
    # kept is below read by design; events count edges, one per other end.
    for t, n in result.get("relations", {}).items():
        extra = f" ({n['no_edge']} with one pulled end)" if n.get("no_edge") else ""
        print(f"relations {t}: {n['read']} read, {n['kept']} kept{extra}")
        for name in n.get("unmapped") or []:
            print(f"  not written: event {name!r} names no relationship verb the vault "
                  f"knows; add it by hand if it matters")
    return 0
