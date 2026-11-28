"""Pricing a logged item stack.

Section 4.1 of the brief: every quantity the plugin records carries the price that was
in force at the moment it was recorded, so a run's value is fixed in the log itself.
The engine never re-prices old events. A price crash or spike only affects events from
that moment on.

This module therefore just reads the prices already in the log. Its one job beyond
addition is to be honest about gaps: a tradeable item whose price was unavailable is
logged with price_each null, and null is not zero.
"""


class UnreadableRecord(Exception):
    """A record this engine does not know how to read."""


def _check(stack):
    """Fail with something useful rather than a KeyError deep in a sum.

    Records written before the item-stack keys were shortened use item_id/qty/
    price_each. Saying so is far more use than a bare KeyError.
    """
    if "q" in stack and "id" in stack:
        return stack
    if "qty" in stack or "item_id" in stack:
        raise UnreadableRecord(
            "this log was written in the older item-stack format (item_id/qty/"
            "price_each) and this engine reads the compact one (id/q/p). Regenerate "
            "synthetic logs, or re-import, or read it with an older engine.")
    raise UnreadableRecord("item stack has neither 'id'/'q' nor the older "
                           "'item_id'/'qty': %r" % (sorted(stack),))


class Pricer:
    """Totals logged item stacks, keeping track of what could not be priced."""

    def __init__(self):
        self.missing = []       # stacks whose price was unavailable when logged

    # An absent "src" is the common case and means ItemManager supplied the price.
    ITEM_MANAGER = "item_manager"

    @staticmethod
    def source(stack):
        """How this stack's price was decided."""
        return stack.get("src", Pricer.ITEM_MANAGER)

    def value(self, stack):
        """Value of one logged stack in gp, or None when the price is unknown."""
        _check(stack)
        price = stack.get("p")
        if price is None:
            self.missing.append(stack)
            return None
        return stack["q"] * price

    def total(self, stacks):
        """Sum of a list of stacks. Unpriced stacks contribute nothing and are flagged."""
        out = 0
        for s in stacks:
            v = self.value(s)
            if v is not None:
                out += v
        return out

    def consumed(self, diffs):
        """Cost of what a diff consumed: the negative quantities, as a positive number.

        A diff mixes two things. Items leaving the inventory are supplies used, so they
        count. Items arriving are loot, already counted from the chest, so they do not.
        """
        out = 0
        for s in diffs:
            _check(s)
            if s["q"] >= 0:
                continue
            price = s.get("p")
            if price is None:
                self.missing.append(s)
                continue
            out += -s["q"] * price
        return out

    @property
    def has_missing(self):
        return bool(self.missing)

    def missing_item_ids(self):
        return sorted({s["id"] for s in self.missing})


def crafted_value(rule, price_of):
    """Worth of an item whose price is not its own, per a spec crafted_value rule.

    `price_of(item_id)` supplies each part's price at the moment of the event.
    Returns None if any part has no price, rather than guessing.

    For Doom this is the Mokhaiotl cloth: the gauntlets it becomes, minus the
    tormented bracelet and the 10,000 demon tears it consumes, minus GE tax.
    """
    out_price = price_of(rule["output"]["item_id"])
    if out_price is None:
        return None
    total = out_price
    for part in rule.get("subtract", []):
        p = price_of(part["item_id"])
        if p is None:
            return None
        total -= p * part["qty"]
    tax = rule.get("ge_tax")
    if tax:
        total -= min(out_price * tax["rate"], tax["cap"])
    return int(round(total))
