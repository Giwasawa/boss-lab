"""Build a scoreboard history from an optional baseline plus plugin runs.

The odds tables are driven by lifetime completions per delve. The plugin only knows
the runs it logged, so a player can give the in-game scoreboard's "Personal" column
as a baseline, and every run that ended after it adds on top. Without a baseline the
history starts at zero and counts only logged runs.

One snapshot is written per counted run, so "dry since the last drop" restarts at the
exact run a unique dropped in. The result has the shape of the scoreboard history
file, so the same odds code reads both.

Reference for site/js/core/history.js; compared in engine/tests/test_site_parity.py.
"""
from .scoreboard import secs, mmss

SLOTS = 9      # delves 1 to 8, then the "8+" bucket


def build(baseline, tables, records):
    """Return {"snapshots": [...], "uniques": [...]}.

    baseline: None, or {"as_of": ISO time, "c": [8 counts], "c8p": n,
              "pb": [up to 9 "m:ss" or "-"], "uniques": [{"item": key, "delve": n}]}
    tables:   the output of runimport.import_runs for the same records
    records:  the run records themselves
    """
    counted = sorted((r for r in records
                      if r.get("outcome") in ("claim", "death") and r.get("boundaries")),
                     key=lambda r: r["started_at"])
    earlier = []
    if baseline:
        earlier = [r["run_id"] for r in counted if r["ended_at"] <= baseline["as_of"]]
        counted = [r for r in counted if r["ended_at"] > baseline["as_of"]]
        c = [int(x) for x in baseline["c"]]
        c8p = int(baseline.get("c8p") or 0)
        pb = list(baseline.get("pb") or [])
        start_when = baseline["as_of"]
        note = "Your scoreboard"
    else:
        c, c8p, pb = [0] * 8, 0, []
        start_when = counted[0]["started_at"] if counted else "1970-01-01T00:00:00Z"
        note = "Before the first logged run"
    pb = [t if t not in (None, "") else "-" for t in pb] + ["-"] * (SLOTS - len(pb))

    snapshots = [{"when": start_when, "c": list(c), "c8p": c8p, "pb": list(pb),
                  "tracker": None, "claims": None, "note": note, "baseline": True}]
    uniques = []
    for u in (baseline or {}).get("uniques") or []:
        uniques.append({"item": u["item"], "when": start_when, "delve": u.get("delve")})
    # A drop the plugin logged before the baseline is owned too, whether or not the
    # player typed it in. It is added unless the typed count already covers it, so
    # one drop is never counted twice.
    typed = {}
    for u in uniques:
        typed[u["item"]] = typed.get(u["item"], 0) + 1
    seen = {}
    for u in tables["run_uniques"]:
        if u["run_id"] not in earlier:
            continue
        seen[u["key"]] = seen.get(u["key"], 0) + 1
        if seen[u["key"]] > typed.get(u["key"], 0):
            uniques.append({"item": u["key"], "when": start_when, "delve": u["delve"]})

    # A delve's best is the fastest of: the baseline, the player's own logged fights,
    # and the best the game itself reported on the kill line.
    fights = {(d["run_id"], d["delve"]): (d["seconds"], d["pb_seconds"])
              for d in tables["run_delves"]}
    found = {}
    for u in tables["run_uniques"]:
        found.setdefault(u["run_id"], []).append(u)

    for r in counted:
        for b in r["boundaries"]:
            if b.get("result") != "cleared":
                continue
            i = b["index"]
            if i <= 8:
                c[i - 1] += 1
                slot = i - 1
            else:
                c8p += 1
                slot = 8
            for f in fights.get((r["run_id"], i), ()):
                held = secs(pb[slot])
                if f is not None and f > 0 and (held is None or f < held):
                    pb[slot] = mmss(f)
        snapshots.append({"when": r["ended_at"], "c": list(c), "c8p": c8p, "pb": list(pb),
                          "tracker": None, "claims": None, "note": None, "baseline": False})
        for u in found.get(r["run_id"], []):
            uniques.append({"item": u["key"], "when": r["ended_at"], "delve": u["delve"]})
    return {"snapshots": snapshots, "uniques": uniques}
