"""Views built from plugin run logs.

Everything here is descriptive. The brief is explicit that the dashboard shows data
and the player decides: no push-or-claim advice, no "you should" anywhere. The supply
view points at where a run went wrong without saying what to do about it.
"""
import statistics
from collections import defaultdict

from .runlog import sessions

EXPENSIVE_MULTIPLE = 1.5     # a delve costing more than this times the player's own median


def _median(xs):
    return statistics.median(xs) if xs else None


def run_ledger(runs, pricer):
    """Every run, newest first: the full history in one table."""
    out = []
    for r in reversed(runs):
        out.append({
            "run_id": r.run_id, "when": r.started_at, "outcome": r.outcome_text(),
            "result": r.result, "depth": r.depth_reached,
            "fight_seconds": r.fight_seconds, "idle_seconds": r.idle_seconds,
            "total_seconds": r.total_seconds,
            "supplies": r.supplies_gp(pricer), "loot": r.loot_gp(pricer),
            "loot_lost": r.loot_lost_gp(pricer), "death_fee": r.death_fee,
            "net": r.net_gp(pricer),
            "unique": ", ".join(r.uniques) or None,
            "spec_version": r.spec_version,
        })
    return out


def run_summary(runs, pricer, limit=6):
    """The dashboard's Last Run section: one row per run, newest first.

    Fields and order match legacy/sample_run.json, which is what the dashboard reads.
    """
    out = []
    for r in reversed(runs[-limit:]):
        out.append({
            "run_id": r.run_id, "when": r.started_at, "outcome": r.outcome_text(),
            "result": r.result, "depth": r.depth_reached,
            "fight_seconds": r.fight_seconds, "idle_seconds": r.idle_seconds,
            "total_seconds": r.total_seconds,
            "supplies": r.supplies_gp(pricer), "loot": r.loot_gp(pricer),
            "loot_lost": r.loot_lost_gp(pricer), "net": r.net_gp(pricer),
            "unique": ", ".join(r.uniques) or None,
        })
    return out


def run_delves(runs, pricer, limit=6):
    """One row per delve of the runs shown in run_summary, with a running net."""
    out = []
    for r in runs[-limit:]:
        cum = 0
        unread_from = None
        for b in r.boundaries:
            # A chest the player skipped holds loot that only shows in the next one
            # opened. `loot_from_delve` says which delves a figure really covers.
            if not b.chest_read:
                if unread_from is None:
                    unread_from = b.index
                covers = None
            else:
                covers = unread_from if unread_from is not None else b.index
                unread_from = None
            loot = 0 if r.died else b.loot_gp(pricer)
            lost = b.loot_gp(pricer) if r.died else 0
            supplies = b.supplies_gp(pricer)
            net = loot - supplies
            cum += net
            out.append({
                "run_id": r.run_id, "delve": b.index, "result": b.result,
                "seconds": int(round(b.seconds or 0)),
                "idle_seconds": int(round(b.idle_seconds or 0)),
                "supplies": supplies, "loot": loot, "loot_lost": lost,
                "net": net, "cum_net": cum,
                "chest_read": b.chest_read, "loot_from_delve": covers,
            })
    return out


def survival_funnel(runs, window=20):
    """How often each delve is reached, cleared and died in, over the last N runs.

    Rolling rather than lifetime, because what matters is how the player is doing
    now, not an average dominated by their first week.
    """
    recent = runs[-window:]
    reached = defaultdict(int)
    cleared = defaultdict(int)
    died = defaultdict(int)
    for r in recent:
        for b in r.boundaries:
            reached[b.index] += 1
            if b.cleared:
                cleared[b.index] += 1
            elif b.result == "died":
                died[b.index] += 1
    out = []
    for d in sorted(reached):
        n = reached[d]
        out.append({
            "delve": d, "reached": n, "cleared": cleared[d], "died": died[d],
            "clear_rate": round(cleared[d] / n, 4) if n else None,
            "death_rate": round(died[d] / n, 4) if n else None,
            "window": len(recent),
        })
    return out


def fatigue(runs, gap_minutes=30):
    """Death rate by position within a session.

    Asks a narrow question: do deaths cluster in the later runs of a sitting?
    """
    by_pos = defaultdict(lambda: {"runs": 0, "deaths": 0, "depth": []})
    for sess in sessions(runs, gap_minutes):
        for i, r in enumerate(sess, 1):
            slot = by_pos[i]
            slot["runs"] += 1
            slot["deaths"] += 1 if r.died else 0
            slot["depth"].append(r.depth_reached)
    out = []
    for pos in sorted(by_pos):
        s = by_pos[pos]
        out.append({
            "run_in_session": pos, "runs": s["runs"], "deaths": s["deaths"],
            "death_rate": round(s["deaths"] / s["runs"], 4) if s["runs"] else None,
            "mean_depth": round(sum(s["depth"]) / len(s["depth"]), 2) if s["depth"] else None,
        })
    return out


def splits(runs, pb_seconds=None):
    """Per delve: best, average, last and a consistency figure.

    Consistency is the standard deviation of the clear times. A low number means the
    delve plays the same way every time; a high one means it is still variable.
    """
    times = defaultdict(list)
    for r in runs:
        for b in r.boundaries:
            if b.cleared and b.seconds:
                times[b.index].append(b.seconds)
    out = []
    for d in sorted(times):
        ts = times[d]
        out.append({
            "delve": d, "clears": len(ts),
            "best": int(round(min(ts))), "mean": round(sum(ts) / len(ts), 1),
            "median": round(_median(ts), 1), "last": int(round(ts[-1])),
            "spread": round(statistics.stdev(ts), 1) if len(ts) > 1 else 0.0,
            "scoreboard_pb": (pb_seconds or {}).get(d),
        })
    return out


def commons_check(runs, pricer, expected_by_depth):
    """Commons taken per claim against the published expectation for that depth.

    expected_by_depth maps depth to expected commons in gp. Deaths are excluded:
    the player kept nothing, so there is nothing to compare.
    """
    by_depth = defaultdict(list)
    for r in runs:
        if r.died:
            continue
        by_depth[r.depth_reached].append(r.loot_gp(pricer))
    out = []
    for depth in sorted(by_depth):
        got = by_depth[depth]
        exp = expected_by_depth.get(depth)
        actual = sum(got) / len(got)
        out.append({
            "depth": depth, "claims": len(got),
            "mean_loot": int(round(actual)),
            "median_loot": int(round(_median(got))),
            "expected": int(round(exp)) if exp is not None else None,
            "ratio": round(actual / exp, 3) if exp else None,
        })
    return out


def supplies_per_delve(runs, pricer):
    """Each delve's cost next to the player's own median for that delve.

    Flags a delve that cost more than EXPENSIVE_MULTIPLE times the median. That marks
    where something went wrong, a bad delve or a panic eat, without saying what to do.
    """
    costs = defaultdict(list)
    for r in runs:
        for b in r.boundaries:
            costs[b.index].append((r, b, b.supplies_gp(pricer)))
    medians = {d: _median([c for _, _, c in v]) for d, v in costs.items()}
    out = []
    for d in sorted(costs):
        med = medians[d]
        for r, b, c in costs[d]:
            out.append({
                "run_id": r.run_id, "when": r.started_at, "delve": d,
                "supplies": c, "median": int(round(med)) if med else 0,
                "ratio": round(c / med, 3) if med else None,
                "expensive": bool(med and c > med * EXPENSIVE_MULTIPLE),
                "result": b.result,
            })
    return out, {d: int(round(m)) if m else 0 for d, m in medians.items()}


def supplies_trend(runs, pricer, bucket=10):
    """Median supply cost per delve over time, in buckets of N runs.

    Answers whether the deep delves get cheaper as the player improves.
    """
    out = []
    for start in range(0, len(runs), bucket):
        chunk = runs[start:start + bucket]
        if not chunk:
            continue
        costs = defaultdict(list)
        for r in chunk:
            for b in r.boundaries:
                costs[b.index].append(b.supplies_gp(pricer))
        for d in sorted(costs):
            out.append({
                "bucket": start // bucket, "from_run": start + 1,
                "to_run": start + len(chunk),
                "from_when": chunk[0].started_at, "to_when": chunk[-1].started_at,
                "delve": d, "runs": len(costs[d]),
                "median_supplies": int(round(_median(costs[d]))),
            })
    return out


def gp_per_hour(runs, pricer, average_value_by_depth=None):
    """What the player actually made per hour, against the average-case figure.

    Actual uses real time including the idle time between delves, and real loot
    including the runs that died. The average-value figure is what the odds say a
    run to that depth is worth, which is the number on the forward-odds tables.
    """
    by_depth = defaultdict(lambda: {"runs": 0, "seconds": 0, "net": 0, "deaths": 0})
    for r in runs:
        s = by_depth[r.depth_reached]
        s["runs"] += 1
        s["seconds"] += r.total_seconds
        s["net"] += r.net_gp(pricer)
        s["deaths"] += 1 if r.died else 0
    out = []
    for depth in sorted(by_depth):
        s = by_depth[depth]
        hours = s["seconds"] / 3600 if s["seconds"] else 0
        avg = (average_value_by_depth or {}).get(depth)
        out.append({
            "depth": depth, "runs": s["runs"], "deaths": s["deaths"],
            "hours": round(hours, 2),
            "net": s["net"],
            "actual_gp_per_hour": int(round(s["net"] / hours)) if hours else None,
            "average_value_gp_per_hour": int(round(avg)) if avg is not None else None,
            "mean_minutes": round(s["seconds"] / s["runs"] / 60, 1) if s["runs"] else None,
        })
    return out


def markers(entries):
    """Event markers the dashboard draws on a timeline, such as "99 Ranged".

    Supplied as data in bosses/<id>/markers.yaml, so adding one is not a code change.
    """
    out = []
    for e in entries or []:
        out.append({"when": e.get("when"), "label": e.get("label"),
                    "kind": e.get("kind", "event"), "note": e.get("note")})
    return sorted(out, key=lambda x: x["when"] or "")
