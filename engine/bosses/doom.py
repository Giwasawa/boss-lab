"""Doom of Mokhaiotl adapter.

Builds the dashboard tables for this boss from a spec plus the two inputs:
scoreboard snapshots (lifetime completions) and plugin run logs (per-run detail).

The scoreboard-driven tables are a faithful port of legacy/doom_dash.py, so the
existing dashboard keeps working unchanged. engine/tests/test_acceptance.py checks
that this reproduces the legacy export to the fourth decimal.
"""
import math

from ..core import analytics, odds
from ..core.scoreboard import secs

ORDINALS = {1: "1st", 2: "2nd", 3: "3rd"}


def ordinal(n):
    return ORDINALS.get(n, "%dth" % n)


class DoomAdapter:
    boss_id = "doom-of-mokhaiotl"

    def __init__(self, spec):
        self.spec = spec
        self.cap = spec.cap
        self.legacy = spec.legacy
        # cloth, eye, treads. The pet is tracked separately: it is not a drop you
        # can sell, so it never enters a value total or the "N+ uniques" counts.
        self.item_keys = spec.unique_keys(include_pet=False)
        self.all_keys = spec.unique_keys()
        self.last_pbs = None      # set by tables(), reused by run_tables()

    # ---- valuation of the uniques, legacy prices ---------------------
    def legacy_values_m(self):
        """Unique values in millions, using the fixed prices the legacy pipeline used.

        Only for runs logged before the plugin existed. Plugin-logged runs carry the
        price recorded at the moment of each event and are never revalued.
        """
        lg = self.legacy
        tears_m = lg["tears_qty"] * lg["demon_tear_gp"] / 1e6
        tax_m = min(lg["gauntlets_m"] * lg["ge_tax_rate"], lg["ge_tax_cap_m"])
        cloth_m = round(lg["gauntlets_m"] - lg["bracelet_m"] - tears_m - tax_m, 2)
        return {"cloth": cloth_m, "eye": lg["eye_m"], "treads": lg["treads_m"]}, tears_m, tax_m

    def depths(self, cycle):
        """(depth, minutes per run) pairs the dashboard shows."""
        return [(d["depth"], cycle + d["minutes_offset"]) for d in self.legacy["depths"]]

    def commons_m(self, depth):
        return self.legacy["commons_m"][depth]

    # ---- odds helpers ------------------------------------------------
    def lam(self, key, counts):
        return odds.lam_from_counts(counts, self.spec.rates(key))

    def per_run(self, key, depth):
        return odds.per_run_rate(self.spec.rates(key), depth, self.cap)

    # ---- the export --------------------------------------------------
    def tables(self, board_history, runs=None, cycle=None):
        """Assemble every table. `runs` are plugin run records; None means none yet."""
        sb = board_history
        cycle = cycle if cycle is not None else self.legacy["default_cycle_minutes"]
        values_m, tears_m, tax_m = self.legacy_values_m()
        lg = self.legacy
        supplies_m = lg["supplies_m"]

        cur = sb.current
        comp = sb.completions(cur)
        base, last = sb.baseline, sb.previous
        bc, lc = sb.completions(base), sb.completions(last)
        owned = sb.owned()
        n_owned = len([i for i in owned if i != "pet"])

        lam = {k: self.lam(k, comp) for k in self.all_keys}
        lam_u = sum(lam[k] for k in self.item_keys)

        # Odds for the next copy restart at the last drop ("dry since last drop").
        lam_eff, reset_from = {}, {}
        for k in self.all_keys:
            counts, since = sb.completions_since_last_drop(k)
            lam_eff[k], reset_from[k] = self.lam(k, counts), since

        t = {}

        # -- snapshots -------------------------------------------------
        t["snapshots"] = []
        for i, s in enumerate(sb.snapshots):
            r = {"i": i, "when": s["when"], "baseline": bool(s.get("baseline"))}
            for k, v in enumerate(s["c"]):
                r["d%d" % (k + 1)] = v
            r["pb17"] = sb.pb_sum(s, 7)
            r["tracker"] = s.get("tracker")
            r["claims"] = s.get("claims")
            t["snapshots"].append(r)

        # -- board -----------------------------------------------------
        t["board"] = []
        for k in self.all_keys:
            got = owned.count(k)
            t["board"].append({
                "target": self.spec.name_of(k),
                "expected": round(lam_eff[k], 3),
                "chance": round(odds.p_atleast(1, lam_eff[k]), 4),
                "owned": got,
                "copy": ordinal(got + 1),
                "counting_since": reset_from[k] or "start",
                "status": "Got it" if got else "Missing",
            })
        for k in (1, 2, 3):
            t["board"].append({
                "target": "%d+ uniques" % k, "expected": None,
                "chance": round(odds.p_atleast(k, lam_u), 4), "owned": n_owned,
                "status": "Got it" if n_owned >= k else ("Next target" if n_owned == k - 1 else "Later"),
            })

        # -- per-delve breakdown ---------------------------------------
        t["perdelve"] = []
        for dl in range(2, self.cap + 1):
            c = comp.get(dl, 0)
            row = {"delve": dl, "label": self.spec.cap_label if dl == self.cap else str(dl), "clears": c}
            for k in self.item_keys:
                rates = self.spec.rates(k)
                row[k] = round(c / rates[dl], 4) if dl in rates else None
            prates = self.spec.rates("pet")
            row["pet"] = round(c / prates[dl], 4) if dl in prates else None
            row["all"] = round(sum(row[k] for k in self.item_keys if row[k]), 4)
            t["perdelve"].append(row)

        # -- personal bests --------------------------------------------
        t["pbs"] = []
        old = base.get("pb") or [None] * 8
        for k, tt in enumerate(cur.get("pb") or []):
            if tt in (None, "-"):
                continue
            o = old[k] if k < len(old) else None
            t["pbs"].append({
                "delve": k + 1,
                "label": self.spec.cap_label if k == self.cap - 1 else str(k + 1),
                "pb": tt, "seconds": secs(tt),
                "since_baseline": (secs(tt) - secs(o)) if o not in (None, "-") else None,
            })

        self.last_pbs = t["pbs"]

        # -- forward odds ----------------------------------------------
        t["forward"] = []
        for depth, cyc in self.depths(cycle):
            u = sum(self.per_run(k, depth) for k in self.item_keys)
            for n in range(0, 101, 5):
                l = n * u
                row = {"depth": depth, "runs": n, "hours": round(n * cyc / 60, 2),
                       "plus1": round(odds.p_atleast(1, l), 4),
                       "plus2": round(odds.p_atleast(2, l), 4)}
                for k in ("eye", "treads", "pet"):
                    row[k] = round(1 - math.exp(-n * self.per_run(k, depth)), 4)
                # "should have by then": every clear so far plus n more runs
                row["cum1"] = round(odds.p_atleast(n_owned + 1, lam_u + l), 4)
                row["cum2"] = round(odds.p_atleast(n_owned + 2, lam_u + l), 4)
                for k in ("eye", "treads", "pet"):
                    row["cum_" + k] = round(
                        odds.p_atleast(1, lam_eff[k] + n * self.per_run(k, depth)), 4)
                t["forward"].append(row)

        # -- per-run averages ------------------------------------------
        t["perrun"] = []
        for depth, cyc in self.depths(cycle):
            u = sum(self.per_run(k, depth) for k in self.item_keys)
            ev_u = sum(self.per_run(k, depth) * values_m[k] for k in self.item_keys)
            ev = ev_u + self.commons_m(depth) - supplies_m
            row = {"depth": depth, "minutes": cyc, "any": round(1 / u)}
            for k in ("eye", "treads", "pet"):
                row[k] = round(1 / self.per_run(k, depth))
            row.update({"value_m": round(ev, 2), "unique_value_m": round(ev_u, 2),
                        "commons_m": self.commons_m(depth),
                        "per_hour_m": round(ev * 60 / cyc, 1)})
            t["perrun"].append(row)

        # -- histogram -------------------------------------------------
        t["histogram"] = []
        for k in range(0, 6):
            share = odds.poisson_pmf(k, lam_u) if k < 5 else odds.p_atleast(5, lam_u)
            t["histogram"].append({
                "uniques": "%d+" % k if k == 5 else str(k), "share": round(share, 4),
                "you": (k == n_owned) or (k == 5 and n_owned >= 5)})

        # -- drymometer and milestones ---------------------------------
        t["dry"], t["milestones"] = [], []
        for depth, cyc in self.depths(cycle):
            u = sum(self.per_run(k, depth) for k in self.item_keys)
            for n in range(0, 101, 2):
                l = lam_u + n * u
                row = {"depth": depth, "runs": n, "hours": round(n * cyc / 60, 2),
                       "expected": round(l, 3), "owned": n_owned,
                       "ahead_if_no_drop": round(odds.p_atleast(n_owned + 1, l), 4),
                       "p_no_drop": round(math.exp(-n * u), 4),
                       "dry_any": round(1 - odds.p_atleast(n_owned + 1, l), 4)}
                for k in self.all_keys:
                    row["dry_" + k] = round(
                        math.exp(-(lam_eff[k] + n * self.per_run(k, depth))), 4)
                t["dry"].append(row)
            m = math.floor(lam_u) + 1
            while len([x for x in t["milestones"] if x["depth"] == depth]) < 3:
                r = math.ceil((m - lam_u) / u)
                t["milestones"].append({"depth": depth, "expected_uniques": m, "runs": r,
                                        "hours": round(r * cyc / 60, 1)})
                m += 1

        # -- summary ---------------------------------------------------
        tracker_latest = next((x["tracker"] for x in reversed(sb.snapshots)
                               if x.get("tracker") is not None), None)
        cloth_count = owned.count("cloth")
        earned = (tracker_latest or 0) + cloth_count * values_m["cloth"]
        t["summary"] = [{
            "when": cur["when"], "runs": comp[1], "d7": comp[7], "d8": comp[8],
            "d8p": comp[self.cap],
            "expected_uniques": round(lam_u, 2), "owned_uniques": n_owned,
            "share_at_or_below": round(1 - odds.p_atleast(n_owned + 1, lam_u), 4),
            "next_target": "%d+ uniques" % (n_owned + 1),
            "next_target_chance": round(odds.p_atleast(n_owned + 1, lam_u), 4),
            "pb17": sb.pb_sum(cur, 7), "pb18": sb.pb_sum(cur, 8),
            "tracker": cur.get("tracker"), "tracker_latest": tracker_latest,
            "cloth_count": cloth_count, "cloth_value": values_m["cloth"],
            "gauntlets": lg["gauntlets_m"], "bracelet": lg["bracelet_m"],
            "tears_cost": round(tears_m, 2), "ge_tax": round(tax_m, 2),
            "baseline_when": base["when"],
            "session_runs": comp[1] - bc[1], "session_d7": comp[7] - bc[7],
            "session_d8": comp[8] - bc[8],
            "last_when": last["when"],
            "last_runs": comp[1] - lc[1], "last_d7": comp[7] - lc[7],
            "last_d8": comp[8] - lc[8],
            "total_earned": round(earned, 2),
            "total_earned_gp": round(earned * 1e6),
            "players_ahead": round(odds.p_atleast(n_owned + 1, lam_u), 4),
            "players_behind": round(1 - odds.p_atleast(n_owned, lam_u), 4),
        }]

        # -- the open decision, both ways -----------------------------
        # The brief leaves two choices to the author and asks that both stay possible:
        # whether "any unique" should also restart from the last unique, and whether
        # to replace the restart idea with per-item comparison bars. Both are exported,
        # so the dashboard can switch between them with no engine change.
        counts_since_any, since_any_when = sb.completions_since_last_drop_any(
            [k for k in self.item_keys])
        lam_u_since = sum(self.lam(k, counts_since_any) for k in self.item_keys)
        t["any_unique"] = [
            {"mode": "lifetime", "expected": round(lam_u, 3), "owned": n_owned,
             "chance_next": round(odds.p_atleast(n_owned + 1, lam_u), 4),
             "counting_since": "start"},
            {"mode": "since_last_unique", "expected": round(lam_u_since, 3), "owned": 0,
             "chance_next": round(odds.p_atleast(1, lam_u_since), 4),
             "counting_since": since_any_when or "start"},
        ]

        # Per-item bars: how a player with exactly your clears compares.
        t["compare"] = []
        for k in self.all_keys:
            got = owned.count(k)
            l = lam[k]
            fewer = 1 - odds.p_atleast(got, l) if got else 0.0
            same = odds.poisson_pmf(got, l)
            t["compare"].append({
                "target": self.spec.name_of(k), "key": k, "owned": got,
                "expected": round(l, 3),
                "fewer": round(fewer, 4), "same": round(same, 4),
                "more": round(odds.p_atleast(got + 1, l), 4),
            })

        t["uniques"] = sb.uniques
        return t

    # ---- run-log driven tables --------------------------------------
    def run_tables(self, runs, pricer, cycle=None):
        """Tables that need plugin run logs. Empty dict when there are none yet,
        so the dashboard keeps its sample data until real runs exist."""
        if not runs:
            return {}
        cycle = cycle if cycle is not None else self.legacy["default_cycle_minutes"]
        values_m, _, _ = self.legacy_values_m()

        # Expected commons and average run value per depth, in gp, for comparison.
        expected_commons = {d: self.commons_m(d) * 1e6 for d in self.legacy["commons_m"]}
        avg_gph = {}
        for depth, cyc in self.depths(cycle):
            ev_u = sum(self.per_run(k, depth) * values_m[k] for k in self.item_keys)
            ev = ev_u + self.commons_m(depth) - self.legacy["supplies_m"]
            avg_gph[depth] = ev * 1e6 * 60 / cyc

        pb_seconds = {}
        for row in self.last_pbs or []:
            if row.get("seconds") is not None:
                pb_seconds[row["delve"]] = row["seconds"]

        per_delve, medians = analytics.supplies_per_delve(runs, pricer)
        return {
            "run_summary": analytics.run_summary(runs, pricer, limit=6),
            "run_delves": analytics.run_delves(runs, pricer, limit=6),
            "run_ledger": analytics.run_ledger(runs, pricer),
            "funnel": analytics.survival_funnel(runs, window=20),
            "fatigue": analytics.fatigue(runs),
            "splits": analytics.splits(runs, pb_seconds),
            "commons_check": analytics.commons_check(runs, pricer, expected_commons),
            "supplies_per_delve": per_delve,
            "supplies_median": [{"delve": d, "median": m} for d, m in sorted(medians.items())],
            "supplies_trend": analytics.supplies_trend(runs, pricer),
            "gph": analytics.gp_per_hour(runs, pricer, avg_gph),
        }
