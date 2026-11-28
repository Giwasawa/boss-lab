// Doom of Mokhaiotl: the odds tables.
//
// A port of DoomAdapter.tables() in engine/bosses/doom.py, which is the reference.
// site/tests/parity.mjs and engine/tests/test_site_parity.py run both on the same
// inputs and compare every value to the fourth decimal, so a change here needs the
// same change there.

import * as odds from '../../core/odds.js';
import { roundTo, secs } from '../../core/util.js';

const ORDINALS = { 1: '1st', 2: '2nd', 3: '3rd' };
const ordinal = (n) => ORDINALS[n] || n + 'th';
const FORWARD_KEYS = ['eye', 'treads', 'pet'];

export class DoomTables {
  /** `ref` is site/data/doom-of-mokhaiotl.json. */
  constructor(ref) {
    this.ref = ref;
    this.cap = ref.cap;
    this.capLabel = ref.cap_label;
    this.legacy = ref.legacy;
    this.rateTables = {};
    for (const u of ref.uniques) {
      const r = {};
      for (const k of Object.keys(u.rates)) r[Number(k)] = u.rates[k];
      this.rateTables[u.key] = r;
    }
    // cloth, eye, treads. The pet is kept apart: it cannot be sold, so it never
    // enters a value total or the "N+ uniques" counts.
    this.itemKeys = ref.uniques.filter((u) => !u.is_pet).map((u) => u.key);
    this.allKeys = ref.uniques.map((u) => u.key);
  }

  rates(key) {
    return this.rateTables[key];
  }

  nameOf(key) {
    const u = this.ref.uniques.find((x) => x.key === key);
    return u.is_pet ? 'Dom (pet)' : u.name;
  }

  legacyValuesM() {
    const lg = this.legacy;
    const tearsM = lg.tears_qty * lg.demon_tear_gp / 1e6;
    const taxM = Math.min(lg.gauntlets_m * lg.ge_tax_rate, lg.ge_tax_cap_m);
    const clothM = roundTo(lg.gauntlets_m - lg.bracelet_m - tearsM - taxM, 2);
    return [{ cloth: clothM, eye: lg.eye_m, treads: lg.treads_m }, tearsM, taxM];
  }

  depths(cycle) {
    return this.legacy.depths.map((d) => [d.depth, cycle + d.minutes_offset]);
  }

  commonsM(depth) {
    return this.legacy.commons_m[depth];
  }

  lam(key, counts) {
    return odds.lamFromCounts(counts, this.rates(key));
  }

  perRun(key, depth) {
    return odds.perRunRate(this.rates(key), depth, this.cap);
  }

  /** Every scoreboard-driven table. `sb` is a Scoreboard. */
  tables(sb, cycle) {
    if (cycle === undefined || cycle === null) cycle = this.legacy.default_cycle_minutes;
    const [valuesM, tearsM, taxM] = this.legacyValuesM();
    const lg = this.legacy;
    const suppliesM = lg.supplies_m;
    const sum = (keys, f) => keys.reduce((a, k) => a + f(k), 0);

    const cur = sb.current;
    const comp = sb.completions(cur);
    const base = sb.baseline;
    const last = sb.previous;
    const bc = sb.completions(base);
    const lc = sb.completions(last);
    const owned = sb.owned();
    const count = (k) => owned.filter((x) => x === k).length;
    const nOwned = owned.filter((x) => x !== 'pet').length;

    const lam = {};
    for (const k of this.allKeys) lam[k] = this.lam(k, comp);
    const lamU = sum(this.itemKeys, (k) => lam[k]);

    // Odds for the next copy restart at the last drop ("dry since last drop").
    const lamEff = {};
    const resetFrom = {};
    for (const k of this.allKeys) {
      const [counts, since] = sb.completionsSinceLastDrop(k);
      lamEff[k] = this.lam(k, counts);
      resetFrom[k] = since;
    }

    const t = {};

    t.snapshots = sb.snapshots.map((s, i) => {
      const r = { i, when: s.when, baseline: Boolean(s.baseline) };
      s.c.forEach((v, k) => { r['d' + (k + 1)] = v; });
      r.pb17 = sb.pbSum(s, 7);
      r.tracker = s.tracker === undefined ? null : s.tracker;
      r.claims = s.claims === undefined ? null : s.claims;
      return r;
    });

    t.board = [];
    for (const k of this.allKeys) {
      const got = count(k);
      t.board.push({
        target: this.nameOf(k),
        expected: roundTo(lamEff[k], 3),
        chance: roundTo(odds.pAtLeast(1, lamEff[k]), 4),
        owned: got,
        copy: ordinal(got + 1),
        counting_since: resetFrom[k] || 'start',
        status: got ? 'Got it' : 'Missing',
      });
    }
    for (const k of [1, 2, 3]) {
      t.board.push({
        target: k + '+ uniques', expected: null,
        chance: roundTo(odds.pAtLeast(k, lamU), 4), owned: nOwned,
        status: nOwned >= k ? 'Got it' : (nOwned === k - 1 ? 'Next target' : 'Later'),
      });
    }

    t.perdelve = [];
    for (let dl = 2; dl <= this.cap; dl++) {
      const c = comp[dl] || 0;
      const row = { delve: dl, label: dl === this.cap ? this.capLabel : String(dl), clears: c };
      for (const k of this.itemKeys) {
        const rates = this.rates(k);
        row[k] = dl in rates ? roundTo(c / rates[dl], 4) : null;
      }
      const prates = this.rates('pet');
      row.pet = dl in prates ? roundTo(c / prates[dl], 4) : null;
      row.all = roundTo(sum(this.itemKeys, (k) => row[k] || 0), 4);
      t.perdelve.push(row);
    }

    t.pbs = [];
    const old = base.pb || [null, null, null, null, null, null, null, null];
    (cur.pb || []).forEach((tt, k) => {
      if (tt === null || tt === '-') return;
      const o = k < old.length ? old[k] : null;
      t.pbs.push({
        delve: k + 1,
        label: k === this.cap - 1 ? this.capLabel : String(k + 1),
        pb: tt, seconds: secs(tt),
        since_baseline: o !== null && o !== '-' ? secs(tt) - secs(o) : null,
      });
    });

    t.forward = [];
    for (const [depth, cyc] of this.depths(cycle)) {
      const u = sum(this.itemKeys, (k) => this.perRun(k, depth));
      for (let n = 0; n <= 100; n += 5) {
        const l = n * u;
        const row = {
          depth, runs: n, hours: roundTo(n * cyc / 60, 2),
          plus1: roundTo(odds.pAtLeast(1, l), 4),
          plus2: roundTo(odds.pAtLeast(2, l), 4),
        };
        for (const k of FORWARD_KEYS) row[k] = roundTo(1 - Math.exp(-n * this.perRun(k, depth)), 4);
        // "should have by then": every clear so far plus n more runs
        row.cum1 = roundTo(odds.pAtLeast(nOwned + 1, lamU + l), 4);
        row.cum2 = roundTo(odds.pAtLeast(nOwned + 2, lamU + l), 4);
        for (const k of FORWARD_KEYS) {
          row['cum_' + k] = roundTo(odds.pAtLeast(1, lamEff[k] + n * this.perRun(k, depth)), 4);
        }
        t.forward.push(row);
      }
    }

    t.perrun = [];
    for (const [depth, cyc] of this.depths(cycle)) {
      const u = sum(this.itemKeys, (k) => this.perRun(k, depth));
      const evU = sum(this.itemKeys, (k) => this.perRun(k, depth) * valuesM[k]);
      const ev = evU + this.commonsM(depth) - suppliesM;
      const row = { depth, minutes: cyc, any: Math.round(1 / u) };
      for (const k of FORWARD_KEYS) row[k] = Math.round(1 / this.perRun(k, depth));
      row.value_m = roundTo(ev, 2);
      row.unique_value_m = roundTo(evU, 2);
      row.commons_m = this.commonsM(depth);
      row.per_hour_m = roundTo(ev * 60 / cyc, 1);
      t.perrun.push(row);
    }

    t.histogram = [];
    for (let k = 0; k < 6; k++) {
      const share = k < 5 ? odds.poissonPmf(k, lamU) : odds.pAtLeast(5, lamU);
      t.histogram.push({
        uniques: k === 5 ? '5+' : String(k), share: roundTo(share, 4),
        you: k === nOwned || (k === 5 && nOwned >= 5),
      });
    }

    t.dry = [];
    t.milestones = [];
    for (const [depth, cyc] of this.depths(cycle)) {
      const u = sum(this.itemKeys, (k) => this.perRun(k, depth));
      for (let n = 0; n <= 100; n += 2) {
        const l = lamU + n * u;
        const row = {
          depth, runs: n, hours: roundTo(n * cyc / 60, 2),
          expected: roundTo(l, 3), owned: nOwned,
          ahead_if_no_drop: roundTo(odds.pAtLeast(nOwned + 1, l), 4),
          p_no_drop: roundTo(Math.exp(-n * u), 4),
          dry_any: roundTo(1 - odds.pAtLeast(nOwned + 1, l), 4),
        };
        for (const k of this.allKeys) {
          row['dry_' + k] = roundTo(Math.exp(-(lamEff[k] + n * this.perRun(k, depth))), 4);
        }
        t.dry.push(row);
      }
      let m = Math.floor(lamU) + 1;
      for (let i = 0; i < 3; i++) {
        const r = Math.ceil((m - lamU) / u);
        t.milestones.push({ depth, expected_uniques: m, runs: r, hours: roundTo(r * cyc / 60, 1) });
        m += 1;
      }
    }

    let trackerLatest = null;
    for (let i = sb.snapshots.length - 1; i >= 0; i--) {
      const v = sb.snapshots[i].tracker;
      if (v !== null && v !== undefined) { trackerLatest = v; break; }
    }
    const clothCount = count('cloth');
    const earned = (trackerLatest || 0) + clothCount * valuesM.cloth;
    t.summary = [{
      when: cur.when, runs: comp[1], d7: comp[7], d8: comp[8],
      d8p: comp[this.cap],
      expected_uniques: roundTo(lamU, 2), owned_uniques: nOwned,
      share_at_or_below: roundTo(1 - odds.pAtLeast(nOwned + 1, lamU), 4),
      next_target: (nOwned + 1) + '+ uniques',
      next_target_chance: roundTo(odds.pAtLeast(nOwned + 1, lamU), 4),
      pb17: sb.pbSum(cur, 7), pb18: sb.pbSum(cur, 8),
      tracker: cur.tracker === undefined ? null : cur.tracker, tracker_latest: trackerLatest,
      cloth_count: clothCount, cloth_value: valuesM.cloth,
      gauntlets: lg.gauntlets_m, bracelet: lg.bracelet_m,
      tears_cost: roundTo(tearsM, 2), ge_tax: roundTo(taxM, 2),
      baseline_when: base.when,
      session_runs: comp[1] - bc[1], session_d7: comp[7] - bc[7],
      session_d8: comp[8] - bc[8],
      last_when: last.when,
      last_runs: comp[1] - lc[1], last_d7: comp[7] - lc[7],
      last_d8: comp[8] - lc[8],
      total_earned: roundTo(earned, 2),
      total_earned_gp: Math.round(earned * 1e6),
      players_ahead: roundTo(odds.pAtLeast(nOwned + 1, lamU), 4),
      players_behind: roundTo(1 - odds.pAtLeast(nOwned, lamU), 4),
    }];

    const [countsSinceAny, sinceAnyWhen] = sb.completionsSinceLastDropAny(this.itemKeys);
    const lamUSince = sum(this.itemKeys, (k) => this.lam(k, countsSinceAny));
    t.any_unique = [
      {
        mode: 'lifetime', expected: roundTo(lamU, 3), owned: nOwned,
        chance_next: roundTo(odds.pAtLeast(nOwned + 1, lamU), 4), counting_since: 'start',
      },
      {
        mode: 'since_last_unique', expected: roundTo(lamUSince, 3), owned: 0,
        chance_next: roundTo(odds.pAtLeast(1, lamUSince), 4),
        counting_since: sinceAnyWhen || 'start',
      },
    ];

    t.compare = [];
    for (const k of this.allKeys) {
      const got = count(k);
      const l = lam[k];
      t.compare.push({
        target: this.nameOf(k), key: k, owned: got,
        expected: roundTo(l, 3),
        fewer: roundTo(got ? 1 - odds.pAtLeast(got, l) : 0, 4),
        same: roundTo(odds.poissonPmf(got, l), 4),
        more: roundTo(odds.pAtLeast(got + 1, l), 4),
      });
    }

    t.uniques = sb.uniques;
    return t;
  }
}
