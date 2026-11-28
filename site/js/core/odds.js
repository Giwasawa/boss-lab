// Poisson drop-odds maths. A port of engine/core/odds.py, which is the reference.
//
// Pure functions. Nothing here knows about a particular boss: callers pass in the
// rate tables from a boss's reference data.

/** P(X >= k) for X ~ Poisson(lam). */
export function pAtLeast(k, lam) {
  let s = 0;
  let term = Math.exp(-lam);
  for (let i = 0; i < k; i++) {
    s += term;
    term *= lam / (i + 1);
  }
  return 1 - s;
}

/** P(X == k) for X ~ Poisson(lam). */
export function poissonPmf(k, lam) {
  let f = 1;
  for (let i = 2; i <= k; i++) f *= i;
  return Math.exp(-lam) * Math.pow(lam, k) / f;
}

const ascending = (rates) => Object.keys(rates).map(Number).sort((a, b) => a - b);

/**
 * Expected drops given how many times each boundary was completed.
 * counts: {boundary: completions}, rates: {boundary: one-in-N}.
 * Summed in ascending boundary order, as the reference does.
 */
export function lamFromCounts(counts, rates) {
  let s = 0;
  for (const d of ascending(rates)) s += (counts[d] || 0) / rates[d];
  return s;
}

/**
 * Chance of one drop per full run to `depth`. Past `cap` the rates stop improving,
 * so every deeper boundary rolls at the capped rate.
 */
export function perRunRate(rates, depth, cap) {
  let base = 0;
  for (const d of ascending(rates)) if (d <= Math.min(depth, cap)) base += 1 / rates[d];
  return base + Math.max(0, depth - cap) / rates[cap];
}
