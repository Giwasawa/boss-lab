"""Load and query a boss spec.

A spec is data: rates, quantities, valuation rules, chat patterns and game ids.
Nothing in engine/core names a boss, so adding one means adding a spec plus an
adapter under engine/bosses/.
"""
import os

import yaml

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BOSSES_DIR = os.path.join(REPO, "bosses")


class BossSpec:
    def __init__(self, raw, path):
        self.raw = raw
        self.path = path
        self.id = raw["id"]
        self.name = raw["name"]
        self.version = raw["version"]
        self.status = raw.get("status", "stub")

    # ---- boundaries -------------------------------------------------
    @property
    def cap(self):
        """Boundary past which rates stop improving."""
        return self.raw["boundaries"]["rate_cap_at"]

    @property
    def cap_label(self):
        return self.raw["boundaries"].get("scoreboard_cap_label")

    def quantity_multiplier(self, boundary):
        """Loot quantity multiplier for a boundary, capped at the deepest stated row."""
        by = self.raw["boundaries"]["quantity_multiplier"]["by_boundary"]
        key = min(boundary, max(by))
        return by[key]

    def scale_quantity(self, qty_at_reference, boundary):
        """Apply the spec's own truncating formula, not a plain multiply.

        Q_n = Q_3 + trunc(Q_3 * M_n). trunc discards the fraction towards zero,
        so this is int() on the product, not round().
        """
        m = self.quantity_multiplier(boundary)
        return qty_at_reference + int(qty_at_reference * m)

    # ---- uniques ----------------------------------------------------
    @property
    def uniques(self):
        return self.raw["uniques"]

    def unique_keys(self, include_pet=True):
        return [u["key"] for u in self.uniques if include_pet or not u.get("is_pet")]

    def rates(self, key):
        for u in self.uniques:
            if u["key"] == key:
                return {int(k): v for k, v in u["rates"].items()}
        raise KeyError("no unique %r in spec %s" % (key, self.id))

    def unique(self, key):
        for u in self.uniques:
            if u["key"] == key:
                return u
        raise KeyError(key)

    def name_of(self, key):
        u = self.unique(key)
        return "Dom (pet)" if u.get("is_pet") else u["name"]

    # ---- valuation --------------------------------------------------
    @property
    def crafted_rules(self):
        return {r["item_id"]: r for r in self.raw.get("crafted_value", [])}

    @property
    def untradeable_ids(self):
        return {e["item_id"] for e in self.raw.get("untradeable_zero_value", [])
                if e.get("item_id") is not None}

    @property
    def untradeable_names(self):
        return {e["name"] for e in self.raw.get("untradeable_zero_value", [])}

    # ---- guaranteed drops -------------------------------------------
    def guaranteed(self, boundary):
        """{item_id -> qty} always awarded at this boundary."""
        out = {}
        for g in self.raw.get("guaranteed", []):
            by = {int(k): v for k, v in g["by_boundary"].items()}
            key = min(boundary, max(by))
            qty = by.get(key, 0)
            if qty:
                out[g["item_id"]] = qty
        return out

    # ---- chat -------------------------------------------------------
    @property
    def chat_patterns(self):
        return {c["key"]: c for c in self.raw.get("chat_patterns", [])}

    def unverified_patterns(self):
        """Patterns not yet confirmed by a capture-mode log."""
        return [c["key"] for c in self.raw.get("chat_patterns", []) if not c.get("verified")]

    # ---- legacy compatibility ---------------------------------------
    @property
    def legacy(self):
        return self.raw.get("legacy", {})


def load(boss_id, bosses_dir=None):
    path = os.path.join(bosses_dir or BOSSES_DIR, boss_id, "spec.yaml")
    with open(path) as f:
        return BossSpec(yaml.safe_load(f), path)


def available(bosses_dir=None):
    d = bosses_dir or BOSSES_DIR
    return sorted(x for x in os.listdir(d)
                  if os.path.exists(os.path.join(d, x, "spec.yaml")))
