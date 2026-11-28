"""Poisson drop-odds maths.

Pure functions. Nothing here knows about any particular boss: callers pass in the
rate tables loaded from a boss spec. The Poisson approximation is the standard one
for independent rare rolls, and matches what the legacy pipeline used.
"""
import math


def p_atleast(k, lam):
    """P(X >= k) for X ~ Poisson(lam)."""
    s, term = 0.0, math.exp(-lam)
    for i in range(k):
        s += term
        term *= lam / (i + 1)
    return 1 - s


def poisson_pmf(k, lam):
    """P(X == k) for X ~ Poisson(lam)."""
    return math.exp(-lam) * lam ** k / math.factorial(k)


def lam_from_counts(counts, rates):
    """Expected drops given how many times each boundary was completed.

    counts: {boundary -> completions}
    rates:  {boundary -> one-in-N denominator}

    Summed in ascending boundary order so the floating-point result is
    reproducible across runs and matches the legacy pipeline bit for bit.
    """
    return sum(counts.get(d, 0) / rates[d] for d in sorted(rates))


def per_run_rate(rates, depth, cap):
    """Chance of one drop per full run to `depth`.

    A run to depth d completes boundaries 1..d, so it rolls once at each
    boundary's own rate. Past `cap` the rates stop improving, so every deeper
    boundary rolls at the capped rate.
    """
    base = sum(1 / rates[d] for d in sorted(rates) if d <= min(depth, cap))
    return base + max(0, depth - cap) / rates[cap]


def one_in(p):
    """Format a probability as '1/N', or '-' when it cannot happen."""
    return "1/%.0f" % (1 / p) if p > 0 else "-"


def pct(x):
    return "%.1f%%" % (100 * x)
