#!/usr/bin/env python3
"""Set Score on every item of the roadmap project from its Impact, Urgency and Effort.

    python3 scripts/roadmap_score.py            set every Score that is missing or wrong
    python3 scripts/roadmap_score.py --check    list them only; exit 1 if any

Score = (Impact x 2 + Urgency) / Effort, with Effort S=1, M=2, L=3, XL=4 (ROADMAP.md).
GitHub projects have no formula fields, so this script keeps Score in step. It needs
`gh` logged in with the `project` scope. An item missing Impact, Urgency or Effort is
left alone.
"""
import json
import subprocess
import sys
from typing import Any

OWNER, PROJECT = "AntTheLimey", "2"
EFFORT = {"S": 1, "M": 2, "L": 3, "XL": 4}


def gh(*args: str) -> Any:
    out = subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout
    return json.loads(out) if out.strip() else None


def score(item: dict[str, Any]) -> float | None:
    impact, urgency, effort = item.get("impact"), item.get("urgency"), item.get("effort")
    if not isinstance(impact, (int, float)) or not isinstance(urgency, (int, float)) or effort not in EFFORT:
        return None
    return round((impact * 2 + urgency) / EFFORT[effort], 2)


def main() -> int:
    check = "--check" in sys.argv[1:]
    items = gh("project", "item-list", PROJECT, "--owner", OWNER, "--limit", "1000", "--format", "json")["items"]
    wrong = [(item, s) for item in items
             if (s := score(item)) is not None and item.get("score") != s]
    for item, s in wrong:
        print(f"{item.get('title', '?')}: {item.get('score')} -> {s}")
    if check:
        print(f"{len(wrong)} score(s) to set; {len(items)} items")
        return 1 if wrong else 0
    if wrong:
        project_id = gh("project", "view", PROJECT, "--owner", OWNER, "--format", "json")["id"]
        fields = gh("project", "field-list", PROJECT, "--owner", OWNER, "--format", "json", "--limit", "60")["fields"]
        field_id = next(f["id"] for f in fields if f["name"] == "Score")
        for item, s in wrong:
            gh("project", "item-edit", "--id", item["id"], "--project-id", project_id,
               "--field-id", field_id, "--number", str(s))
    print(f"{len(wrong)} score(s) set; {len(items)} items")
    return 0


if __name__ == "__main__":
    sys.exit(main())
