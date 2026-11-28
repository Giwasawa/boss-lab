// Small helpers shared by the engine and the importer.
//
// The Python engine is the reference, so where Python and JavaScript disagree on
// arithmetic this follows Python.

/** Python's round(): halves go to the even neighbour, so 10.5 is 10 and 11.5 is 12. */
export function pyRound(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/**
 * Python's round(x, n). Both languages round on the exact binary value of x, and
 * differ only on a true tie such as 3.125, which Python sends to the even neighbour
 * and toFixed sends up. toFixed prints the exact value, so a tie is a 5 followed by
 * nothing but zeros.
 */
export function roundTo(x, n) {
  const up = Number(x.toFixed(n));
  const tail = Math.abs(x).toFixed(n + 30).split('.')[1].slice(n);
  if (!/^50*$/.test(tail)) return up;
  const step = Math.pow(10, -n);
  const units = Math.round(Math.abs(up) / step);
  return units % 2 === 0 ? up : Number((up - Math.sign(x) * step).toFixed(n));
}

/** "m:ss" or "m:ss.ff" to whole seconds. "-", "" and null mean no time recorded. */
export function secs(t) {
  if (t === null || t === undefined || t === '-' || t === '') return null;
  const [m, s] = String(t).split(':');
  return parseInt(m, 10) * 60 + Math.trunc(parseFloat(s));
}

export function mmss(s) {
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
