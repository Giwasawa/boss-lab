"""Scoreboard history: lifetime completions per boundary, plus unique acquisitions.

This is input 1 of the brief's section 5. Before the plugin existed, the author read the
in-game scoreboard off screenshots, so these totals are the authoritative record of
lifetime completions. Per-run detail comes from plugin run logs instead (runlog.py).

The storage format is the legacy scoreboard log: a list of snapshots, each carrying the
"Personal" column of the scoreboard, and a list of unique drops.
"""
import json


def secs(t):
    """'m:ss' or 'm:ss.ff' to seconds. '-', '' and None mean no time recorded."""
    if t in (None, "-", ""):
        return None
    m, s = t.split(":")
    return int(m) * 60 + int(float(s)) if "." in s else int(m) * 60 + int(s)


def mmss(s):
    return "%d:%02d" % (s // 60, s % 60)


class Scoreboard:
    """A history of scoreboard snapshots and unique drops for one boss."""

    def __init__(self, snapshots, uniques, cap=9):
        self.snapshots = snapshots
        self.uniques = uniques
        self.cap = cap

    @classmethod
    def from_file(cls, path, cap=9):
        with open(path) as f:
            db = json.load(f)
        return cls(db.get("snapshots", []), db.get("uniques", []), cap)

    # ---- completions -------------------------------------------------
    def completions(self, snap):
        """{boundary -> lifetime completions}.

        Key `cap` holds the scoreboard's "8+" bucket: every delve past 8, which all
        roll at the capped rates, so they count as `cap` rolls.
        """
        d = {i + 1: v for i, v in enumerate(snap["c"])}
        d[self.cap] = snap.get("c8p", 0) or 0
        return d

    @property
    def current(self):
        return self.snapshots[-1]

    @property
    def baseline(self):
        """The most recent snapshot marked as the start of a session."""
        earlier = [x for x in self.snapshots[:-1] if x.get("baseline")]
        return earlier[-1] if earlier else self.snapshots[0]

    @property
    def previous(self):
        return self.snapshots[-2] if len(self.snapshots) > 1 else self.current

    def owned(self, include_pet=True):
        return [u["item"] for u in self.uniques if include_pet or u["item"] != "pet"]

    def count_owned(self, key):
        return self.owned().count(key)

    # ---- personal bests ----------------------------------------------
    def pb_sum(self, snap, n):
        """Added-up PB over the first n boundaries, or None if any is missing."""
        pb = snap.get("pb") or []
        v = [secs(t) for t in pb[:n] if t not in (None, "-")]
        return sum(v) if len(v) == n else None

    # ---- "dry since last drop" ---------------------------------------
    def completions_since_last_drop(self, key):
        """Completions made since this item last dropped, and the baseline used.

        Once an item is owned, its odds restart from that drop: only clears after
        the drop count towards the next copy. With scoreboard snapshots the
        baseline is the first snapshot at or after the drop, which is approximate.
        Plugin run logs make it exact.
        """
        comp = self.completions(self.current)
        drops = [u["when"] for u in self.uniques if u["item"] == key]
        if not drops:
            return comp, None
        last_drop = max(drops)
        later = [x for x in self.snapshots if x["when"] >= last_drop]
        base = later[0] if later else self.current
        bc = self.completions(base)
        return {d: comp[d] - bc.get(d, 0) for d in comp}, base["when"]

    def completions_since_last_drop_any(self, keys):
        """Completions since ANY of these items last dropped.

        The brief leaves it open whether the "any unique" counter should restart at
        the last unique. This supplies the restarted version; the lifetime version is
        just completions(current). Both are exported so the choice stays open.
        """
        comp = self.completions(self.current)
        drops = [u["when"] for u in self.uniques if u["item"] in keys]
        if not drops:
            return comp, None
        last_drop = max(drops)
        later = [x for x in self.snapshots if x["when"] >= last_drop]
        base = later[0] if later else self.current
        bc = self.completions(base)
        return {d: comp[d] - bc.get(d, 0) for d in comp}, base["when"]
