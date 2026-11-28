// Build a scoreboard history from an optional baseline plus plugin runs.
// A port of engine/core/history.py, which is the reference and explains the rules.

import { secs, mmss } from './util.js';

const SLOTS = 9; // delves 1 to 8, then the "8+" bucket

export function buildHistory(baseline, tables, records) {
  let counted = records
    .filter((r) => (r.outcome === 'claim' || r.outcome === 'death') && r.boundaries && r.boundaries.length)
    .slice()
    .sort((a, b) => (a.started_at < b.started_at ? -1 : a.started_at > b.started_at ? 1 : 0));
  let c, c8p, pb, startWhen, note;
  const earlier = new Set();
  if (baseline) {
    for (const r of counted) if (r.ended_at <= baseline.as_of) earlier.add(r.run_id);
    counted = counted.filter((r) => r.ended_at > baseline.as_of);
    c = baseline.c.map((x) => Math.trunc(Number(x)));
    c8p = Math.trunc(Number(baseline.c8p || 0));
    pb = (baseline.pb || []).slice();
    startWhen = baseline.as_of;
    note = 'Your scoreboard';
  } else {
    c = [0, 0, 0, 0, 0, 0, 0, 0];
    c8p = 0;
    pb = [];
    startWhen = counted.length ? counted[0].started_at : '1970-01-01T00:00:00Z';
    note = 'Before the first logged run';
  }
  pb = pb.map((t) => (t === null || t === undefined || t === '' ? '-' : t));
  while (pb.length < SLOTS) pb.push('-');

  const snapshots = [{
    when: startWhen, c: c.slice(), c8p, pb: pb.slice(),
    tracker: null, claims: null, note, baseline: true,
  }];
  const uniques = [];
  for (const u of (baseline && baseline.uniques) || []) {
    uniques.push({ item: u.item, when: startWhen, delve: u.delve === undefined ? null : u.delve });
  }
  // A drop the plugin logged before the baseline is owned too, whether or not the
  // player typed it in. It is added unless the typed count already covers it, so one
  // drop is never counted twice.
  const typed = {};
  for (const u of uniques) typed[u.item] = (typed[u.item] || 0) + 1;
  const seen = {};
  for (const u of tables.run_uniques) {
    if (!earlier.has(u.run_id)) continue;
    seen[u.key] = (seen[u.key] || 0) + 1;
    if (seen[u.key] > (typed[u.key] || 0)) uniques.push({ item: u.key, when: startWhen, delve: u.delve });
  }

  const fights = new Map();
  // A delve's best is the fastest of: the baseline, the player's own logged fights,
  // and the best the game itself reported on the kill line.
  for (const d of tables.run_delves) fights.set(d.run_id + '|' + d.delve, [d.seconds, d.pb_seconds]);
  const found = new Map();
  for (const u of tables.run_uniques) {
    if (!found.has(u.run_id)) found.set(u.run_id, []);
    found.get(u.run_id).push(u);
  }

  for (const r of counted) {
    for (const b of r.boundaries) {
      if (b.result !== 'cleared') continue;
      const i = b.index;
      let slot;
      if (i <= 8) { c[i - 1] += 1; slot = i - 1; } else { c8p += 1; slot = 8; }
      for (const f of fights.get(r.run_id + '|' + i) || []) {
        const held = secs(pb[slot]);
        if (f !== null && f > 0 && (held === null || f < held)) pb[slot] = mmss(f);
      }
    }
    snapshots.push({
      when: r.ended_at, c: c.slice(), c8p, pb: pb.slice(),
      tracker: null, claims: null, note: null, baseline: false,
    });
    for (const u of found.get(r.run_id) || []) {
      uniques.push({ item: u.key, when: r.ended_at, delve: u.delve });
    }
  }
  return { snapshots, uniques };
}
