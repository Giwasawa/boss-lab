// Scoreboard history: lifetime completions per boundary, plus unique drops.
// A port of engine/core/scoreboard.py, which is the reference.

import { secs } from './util.js';

export class Scoreboard {
  constructor(snapshots, uniques, cap = 9) {
    this.snapshots = snapshots;
    this.uniques = uniques;
    this.cap = cap;
  }

  /** {boundary: completions}. Key `cap` holds the "8+" bucket. */
  completions(snap) {
    const d = {};
    snap.c.forEach((v, i) => { d[i + 1] = v; });
    d[this.cap] = snap.c8p || 0;
    return d;
  }

  get current() {
    return this.snapshots[this.snapshots.length - 1];
  }

  /** The most recent earlier snapshot marked as the start of a session. */
  get baseline() {
    const earlier = this.snapshots.slice(0, -1).filter((x) => x.baseline);
    return earlier.length ? earlier[earlier.length - 1] : this.snapshots[0];
  }

  get previous() {
    return this.snapshots.length > 1 ? this.snapshots[this.snapshots.length - 2] : this.current;
  }

  owned() {
    return this.uniques.map((u) => u.item);
  }

  /** Added-up PB over the first n boundaries, or null if any is missing. */
  pbSum(snap, n) {
    const v = (snap.pb || []).slice(0, n).filter((t) => t !== null && t !== '-').map(secs);
    return v.length === n ? v.reduce((a, b) => a + b, 0) : null;
  }

  _since(keys) {
    const comp = this.completions(this.current);
    const drops = this.uniques.filter((u) => keys.includes(u.item)).map((u) => u.when);
    if (!drops.length) return [comp, null];
    const lastDrop = drops.reduce((a, b) => (a > b ? a : b));
    const later = this.snapshots.filter((x) => x.when >= lastDrop);
    const base = later.length ? later[0] : this.current;
    const bc = this.completions(base);
    const out = {};
    for (const d of Object.keys(comp)) out[d] = comp[d] - (bc[d] || 0);
    return [out, base.when];
  }

  /** Completions made since this item last dropped, and the snapshot counted from. */
  completionsSinceLastDrop(key) {
    return this._since([key]);
  }

  /** Completions since any of these items last dropped. */
  completionsSinceLastDropAny(keys) {
    return this._since(keys);
  }
}
