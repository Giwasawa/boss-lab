"""Read the plugin's run logs.

This is input 2 of the brief's section 5: per-run detail from the date the plugin
started running. Lifetime completion totals still come from the scoreboard, because
the plugin was not there for the earlier runs.

Layout written by the plugin:
    ~/.runelite/plugin-data/boss-lab/<boss-id>/runs-YYYY-MM.jsonl
    ~/.runelite/plugin-data/boss-lab/<boss-id>/runs-YYYY-MM.jsonl.gz   (previous months)
"""
import glob
import gzip
import json
import os

from . import valuation


def default_log_dir(boss_id):
    """Where the plugin writes, derived the same way the plugin derives it."""
    base = os.environ.get("RUNELITE_DIR") or os.path.join(os.path.expanduser("~"), ".runelite")
    return os.path.join(base, "plugin-data", "boss-lab", boss_id)


class Boundary:
    """One delve of one run."""

    def __init__(self, raw):
        self.raw = raw
        self.index = raw["index"]
        self.label = raw.get("label") or str(raw["index"])
        self.result = raw["result"]
        self.seconds = raw.get("duration_s")
        self.idle_seconds = raw.get("idle_s")
        self.damage_taken = raw.get("damage_taken")
        self.prayer_used = raw.get("prayer_used")
        self.uniques = raw.get("uniques") or []
        # The player moved on without opening the chest, so this delve's loot is
        # counted in the next delve whose chest was read. Its own figure is not zero,
        # it is unknown.
        self.chest_read = not raw.get("chest_not_read")

    @property
    def cleared(self):
        return self.result == "cleared"

    def loot_gp(self, pricer):
        return pricer.total(self.raw.get("loot") or [])

    def supplies_gp(self, pricer):
        """What this delve consumed: the negative side of every diff."""
        total = 0
        for field in ("inventory_diff", "equipment_diff", "rune_pouch_diff"):
            total += pricer.consumed(self.raw.get(field) or [])
        return total


class Run:
    def __init__(self, raw):
        self.raw = raw
        self.run_id = raw["run_id"]
        self.started_at = raw["started_at"]
        self.ended_at = raw.get("ended_at")
        self.outcome = raw["outcome"]
        self.depth_reached = raw["depth_reached"]
        self.death_fee = raw.get("death_fee") or 0
        self.chest_value_last = raw.get("chest_value_last")
        self.spec_version = raw.get("spec_version")
        self.boundaries = [Boundary(b) for b in raw.get("boundaries", [])]
        # A pruned record has had its per-boundary diffs dropped, so its money figures
        # were baked in before that happened and are read back rather than recomputed.
        self.totals = raw.get("totals")
        self.pruned = bool(raw.get("pruned"))

    # ---- timing ------------------------------------------------------
    @property
    def fight_seconds(self):
        return int(round(sum(b.seconds or 0 for b in self.boundaries)))

    @property
    def idle_seconds(self):
        return int(round(sum(b.idle_seconds or 0 for b in self.boundaries)))

    @property
    def total_seconds(self):
        return self.fight_seconds + self.idle_seconds

    # ---- outcome -----------------------------------------------------
    @property
    def died(self):
        return self.outcome == "death"

    @property
    def kept_loot(self):
        """Whether what the chest showed was banked.

        Only a claim banks it. A death forfeits it. A run that ended in a logout or was
        never seen to end is not known to have banked anything, so it counts nothing
        rather than assuming the best. Records from before outcomes were tracked
        properly said "unknown" for everything and carried no loot at all, so this
        changes no figure for them.
        """
        return self.outcome == "claim"

    @property
    def result(self):
        if self.died:
            return "death"
        return "claim" if self.outcome == "claim" else "left"

    @property
    def left_mid_delve(self):
        """Whether the last delve was still being fought when the run ended."""
        return bool(self.boundaries) and self.boundaries[-1].result == "left"

    @property
    def uniques(self):
        out = []
        for b in self.boundaries:
            out.extend(b.uniques)
        return out

    # ---- money -------------------------------------------------------
    def supplies_gp(self, pricer):
        if self.totals is not None:
            return self.totals.get("supplies", 0)
        return sum(b.supplies_gp(pricer) for b in self.boundaries)

    def loot_gp(self, pricer):
        """Loot the player kept. A death forfeits everything, so zero."""
        if self.totals is not None:
            return self.totals.get("loot", 0)
        if not self.kept_loot:
            return 0
        return sum(b.loot_gp(pricer) for b in self.boundaries)

    def loot_lost_gp(self, pricer):
        """Loot forfeited to a death.

        A death shows no chest interface, so the figure is the last value the chest
        showed before the run ended. Confirmed in game 2026-11-26.
        """
        if self.totals is not None:
            return self.totals.get("loot_lost", 0)
        if not self.died:
            return 0
        if self.chest_value_last is not None:
            return self.chest_value_last
        return sum(b.loot_gp(pricer) for b in self.boundaries)

    def net_gp(self, pricer):
        """Kept loot minus supplies, minus the reclaim fee on a death."""
        if self.totals is not None:
            return self.totals.get("net", 0)
        return self.loot_gp(pricer) - self.supplies_gp(pricer) - (self.death_fee if self.died else 0)

    def outcome_text(self):
        unit = "delve"
        if self.died:
            return "Died in %s %d" % (unit, self.depth_reached)
        if self.left_mid_delve:
            return "Left during %s %d" % (unit, self.depth_reached)
        if self.outcome == "logout":
            return "Logged out in %s %d" % (unit, self.depth_reached)
        if self.outcome == "unknown":
            return "Unclear, reached %s %d" % (unit, self.depth_reached)
        return "Claimed after %s %d" % (unit, self.depth_reached)


def read_dir(path, boss_id=None):
    """Every run in a log folder, oldest first. Handles gzipped older months.

    `path` may also be a single file: a month's log, or the text the plugin's
    "Copy run data" button puts on the clipboard, saved to a file.
    """
    runs = []
    if path and os.path.isfile(path):
        files = [path]
    elif path and os.path.isdir(path):
        files = sorted(glob.glob(os.path.join(path, "*.jsonl"))
                       + glob.glob(os.path.join(path, "*.jsonl.gz")))
    else:
        return runs
    for f in files:
        opener = gzip.open if f.endswith(".gz") else open
        with opener(f, "rt") as fh:
            for lineno, line in enumerate(fh, 1):
                line = line.strip()
                if not line:
                    continue
                try:
                    raw = json.loads(line)
                except ValueError:
                    # A half-written final line can happen if the client was killed
                    # mid-write. Skip it rather than lose the whole file.
                    continue
                if not isinstance(raw, dict) or "boss_lab_export" in raw:
                    # The header line of a "Copy run data" export, not a run.
                    continue
                if boss_id and raw.get("boss") != boss_id:
                    continue
                runs.append(Run(raw))
    runs.sort(key=lambda r: r.started_at)
    return runs


def sessions(runs, gap_minutes=30):
    """Group runs into play sessions, splitting on a gap with no runs.

    Used by the fatigue view, which asks whether deaths cluster late in a session.
    """
    import datetime

    def parse(ts):
        return datetime.datetime.fromisoformat(ts.replace("Z", "+00:00"))

    out, current = [], []
    for r in runs:
        if current:
            prev_end = parse(current[-1].ended_at or current[-1].started_at)
            if (parse(r.started_at) - prev_end).total_seconds() > gap_minutes * 60:
                out.append(current)
                current = []
        current.append(r)
    if current:
        out.append(current)
    return out
