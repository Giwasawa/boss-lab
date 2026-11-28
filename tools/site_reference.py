#!/usr/bin/env python3
"""Run the Python engine on the dashboard's test cases and print what it produced.

    python3 tools/site_reference.py > reference.json

The Python engine is the reference for the JavaScript one in site/js. This writes,
for every case in site/tests/cases.json, the run tables, the scoreboard history built
from them, and the odds tables. site/tests/parity.mjs writes the same from JavaScript,
and engine/tests/test_site_parity.py compares the two.
"""
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO)

from engine.bosses.doom import DoomAdapter              # noqa: E402
from engine.core import history, runimport, spec        # noqa: E402
from engine.core.scoreboard import Scoreboard           # noqa: E402

BOSS = "doom-of-mokhaiotl"


def read_records(paths):
    """Every run record in the files, once per run_id, in the order first seen."""
    out, seen = [], set()
    for p in paths:
        with open(os.path.join(REPO, p)) as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                x = json.loads(line)
                if "run_id" not in x or x["run_id"] in seen:
                    continue
                seen.add(x["run_id"])
                out.append(x)
    return out


def run_case(case, s, ref):
    records = read_records(case["files"])
    tables = runimport.import_runs(records, ref["items"], ref["unique_ids"])
    hist = history.build(case["baseline"], tables, records)
    sb = Scoreboard(hist["snapshots"], hist["uniques"], cap=s.cap)
    return {"name": case["name"], "import": tables, "history": hist,
            "odds": DoomAdapter(s).tables(sb)}


def main():
    with open(os.path.join(REPO, "site", "tests", "cases.json")) as f:
        cases = json.load(f)
    with open(os.path.join(REPO, "site", "data", "%s.json" % BOSS)) as f:
        ref = json.load(f)
    s = spec.load(BOSS)
    json.dump([run_case(c, s, ref) for c in cases], sys.stdout)


if __name__ == "__main__":
    main()
