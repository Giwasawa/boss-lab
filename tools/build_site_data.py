#!/usr/bin/env python3
"""Generate the reference data the public dashboard reads.

    python3 tools/build_site_data.py            # write site/data/<boss-id>.json
    python3 tools/build_site_data.py --check    # fail if a written file is stale

bosses/<id>/spec.yaml stays the single source of truth. The page cannot read YAML
without a library, and it makes no network calls beyond its own files, so the subset
it needs is generated here and committed: drop rates, the unique item ids, and item
names. CI fails if the committed file is out of step with the spec.
"""
import argparse
import json
import os
import sys

import yaml

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BOSSES = ["doom-of-mokhaiotl"]
# The charged staff is the same unique as the uncharged one that drops.
EXTRA_UNIQUE_IDS = {"doom-of-mokhaiotl": {31113: "eye"}}


def build(boss_id):
    base = os.path.join(REPO, "bosses", boss_id)
    with open(os.path.join(base, "spec.yaml")) as f:
        spec = yaml.safe_load(f)

    items = {}
    for c in spec.get("commons", []):
        if c.get("item_id") is not None:
            items[str(c["item_id"])] = {"name": c["name"], "category": "Loot"}
    for u in spec["uniques"]:
        items[str(u["item_id"])] = {"name": u["name"], "category": "Loot"}
    path = os.path.join(base, "items.yaml")
    if os.path.exists(path):
        with open(path) as f:
            for item_id, entry in (yaml.safe_load(f) or {}).get("items", {}).items():
                # A supply that is also on the drop table keeps its supply category.
                items[str(item_id)] = {"name": entry["name"],
                                       "category": entry.get("category", "Other")}

    unique_ids = {str(u["item_id"]): u["key"] for u in spec["uniques"]}
    for item_id, key in EXTRA_UNIQUE_IDS.get(boss_id, {}).items():
        unique_ids[str(item_id)] = key

    return {
        "id": spec["id"], "name": spec["name"], "version": spec["version"],
        "cap": spec["boundaries"]["rate_cap_at"],
        "cap_label": spec["boundaries"]["scoreboard_cap_label"],
        "uniques": [{"key": u["key"], "name": u["name"], "is_pet": bool(u.get("is_pet")),
                     "min_boundary": u["min_boundary"],
                     "rates": {str(k): v for k, v in u["rates"].items()}}
                    for u in spec["uniques"]],
        "unique_ids": unique_ids,
        "legacy": spec["legacy"],
        "items": {k: items[k] for k in sorted(items, key=int)},
        "licence": "Drop rates and item names from the Old School RuneScape Wiki, CC BY-SA.",
    }


def render(data):
    return json.dumps(data, indent=1, sort_keys=True) + "\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    stale = False
    for boss_id in BOSSES:
        out = os.path.join(REPO, "site", "data", "%s.json" % boss_id)
        text = render(build(boss_id))
        rel = os.path.relpath(out, REPO)
        if args.check:
            current = open(out).read() if os.path.exists(out) else None
            if current != text:
                stale = True
                print("STALE %s  (run tools/build_site_data.py)" % rel)
            else:
                print("ok    %s" % rel)
        else:
            os.makedirs(os.path.dirname(out), exist_ok=True)
            with open(out, "w") as f:
                f.write(text)
            print("wrote %s" % rel)
    sys.exit(1 if stale else 0)


if __name__ == "__main__":
    main()
