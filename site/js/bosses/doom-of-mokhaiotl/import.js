// Doom of Mokhaiotl: turn run records into the per-run tables.
//
// A port of engine/core/runimport.py, which is the reference and explains every
// rule. The two are compared table by table in the parity tests, so a rule changed
// here has to be changed there too.
//
// Records reaching this function have been through core/load.js, which checks their
// shape. Nothing here writes to the page.

import { pyRound } from '../../core/util.js';

const TICK = 0.6;
const LEVEL_DURATION_VARP = 4804;

const TAG = /@[a-z_]+@|<[^>]*>/g;
const NEWPB = /Delve level: (\d+) duration: (\d+):(\d\d) \(new personal best\)/;
const DUR = /Delve level: (\d+) duration: (\d+):(\d\d)\. Personal best: (\d+):(\d\d)/;
const FULL = /Delve level 1 - 8 duration: (\d+):(\d\d)(?:\. Personal best: (\d+):(\d\d)| \((new personal best)\))?/;
const DEEP = /Deep delves completed: (\d+)/;
const FEE = /Payment has been taken from your bank: ([\d,]+) x Coins/;
const PET_LINES = [
  "You have a funny feeling like you're being followed",
  'You feel something weird sneaking into your backpack',
];
const FULL_RUN = '1-8';

/** Strip the game's colour markers: "@mes_hl_red@0:43</col>" becomes "0:43". */
export function clean(s) {
  return (s || '').replace(TAG, '');
}

function itemName(items, id) {
  const entry = items[String(id)];
  if (entry) return [entry.name, entry.category || 'Other'];
  return ['Item ' + id, 'Other'];
}

const mmssToSecs = (m, s) => parseInt(m, 10) * 60 + parseInt(s, 10);
const stackValue = (stacks) => stacks.reduce((a, it) => a + it.q * (it.p || 0), 0);
const chatOf = (r) => (r.unknown_events || [])
  .filter((e) => e.kind === 'chat')
  .map((e) => [e.tick, clean(e.detail)]);

/** [[key, delve]] for each unique in a run, at the first delve it showed in. */
export function detectUniques(r, uniqueIds) {
  const chat = chatOf(r);
  const seen = new Set();
  const out = [];
  const bs = r.boundaries || [];
  bs.forEach((b, n) => {
    const hi = n + 1 < bs.length ? bs[n + 1].start_tick - 1 : b.end_tick + 5;
    const keys = (b.uniques || []).slice();
    for (const it of b.loot || []) {
      if (Object.prototype.hasOwnProperty.call(uniqueIds, String(it.id))) keys.push(uniqueIds[String(it.id)]);
    }
    for (const [t, txt] of chat) {
      if (b.start_tick <= t && t <= hi && PET_LINES.some((p) => txt.startsWith(p))) keys.push('pet');
    }
    for (const k of keys) {
      if (seen.has(k) || (k !== 'pet' && r.outcome !== 'claim')) continue;
      seen.add(k);
      out.push([k, b.index]);
    }
  });
  return out;
}

/**
 * records:   run records, already de-duplicated by run_id
 * items:     {"<item id>": {name, category}}
 * uniqueIds: {"<item id>": unique key}
 */
export function importRuns(records, items, uniqueIds) {
  const raw = records.slice().sort((a, b) => (a.started_at < b.started_at ? -1 : a.started_at > b.started_at ? 1 : 0));
  const summary = [];
  let delves = [];
  const supplies = [];
  const chest = [];
  const uniques = [];
  const best = new Map(); // delve -> PB seconds as last reported by the game, across runs
  let bestFull = null;
  let skipped = 0;

  raw.forEach((r, n) => {
    if ((r.outcome !== 'claim' && r.outcome !== 'death') || !r.boundaries || !r.boundaries.length) {
      skipped += 1;
      return;
    }
    const ev = r.unknown_events || [];
    const timer = ev.filter((e) => e.kind === 'varp' && e.id === LEVEL_DURATION_VARP
      && e.detail !== null && e.detail !== undefined && e.detail !== '0');
    const chat = chatOf(r);
    const pbLines = r.pb_lines || [];
    const bestOf = (i) => (best.has(i) ? best.get(i) : null);

    let fee = 0;
    for (const [, text] of chat) {
      const m = FEE.exec(text);
      if (m) fee += parseInt(m[1].replace(/,/g, ''), 10);
    }
    if (r.death_fee !== null && r.death_fee !== undefined) fee = r.death_fee; // 0.3.0+ logs it directly
    const died = r.outcome === 'death';

    let prevChest = 0;
    let cum = 0;
    const used = new Map();
    let unreadFrom = null;
    let priceMissing = false;
    const rows = [];
    for (const b of r.boundaries) {
      const lo = b.start_tick;
      const hi = b.end_tick;
      const wall = Number(b.duration_s || 0);
      const ticks = timer.filter((e) => lo <= e.tick && e.tick <= hi);
      let fight = null;
      let pb = null;
      let newPb = false;
      if (ticks.length) fight = parseInt(ticks[ticks.length - 1].detail, 10) * TICK;
      for (const [tick, text] of chat) {
        if (!(lo <= tick && tick <= hi)) continue;
        let m = DUR.exec(text);
        if (m && parseInt(m[1], 10) === b.index) {
          if (fight === null) fight = mmssToSecs(m[2], m[3]);
          pb = mmssToSecs(m[4], m[5]);
          best.set(b.index, pb);
        }
        m = NEWPB.exec(text);
        if (m && parseInt(m[1], 10) === b.index) {
          // Compared against the best it beat, which then becomes the best.
          const s = mmssToSecs(m[2], m[3]);
          if (fight === null) fight = s;
          pb = bestOf(b.index);
          newPb = true;
          best.set(b.index, s);
        }
      }
      if (pb === null && !newPb) {
        // Capture mode was off, so there is no chat to read. The plugin parsed the
        // same line itself and kept the result.
        for (const line of pbLines) {
          if (line.delve !== b.index) continue;
          if (line.is_new_pb) {
            pb = bestOf(b.index);
            newPb = true;
            best.set(b.index, pyRound(line.duration_s));
          } else if (line.pb_s !== null && line.pb_s !== undefined) {
            pb = pyRound(line.pb_s);
            best.set(b.index, pb);
          }
        }
      }
      if (fight === null) fight = wall;
      const fightS = pyRound(fight);
      const downS = Math.max(0, pyRound(Math.max(wall - fight, b.idle_s || 0)));

      const chestNow = b.chest_value_gp === undefined ? null : b.chest_value_gp;
      const gain = chestNow === null ? 0 : Math.max(0, chestNow - prevChest);
      const cleared = b.result === 'cleared';
      let chestSkipped;
      let covers;
      if (chestNow === null) {
        chestSkipped = cleared;
        covers = null;
        if (cleared && unreadFrom === null) unreadFrom = b.index;
      } else {
        prevChest = chestNow;
        chestSkipped = false;
        covers = unreadFrom !== null ? unreadFrom : b.index;
        unreadFrom = null;
      }

      // Net each item across the three, so a swap (inventory -1, gear +1) is free.
      const net = new Map();
      for (const key of ['inventory_diff', 'equipment_diff', 'rune_pouch_diff']) {
        for (const it of b[key] || []) {
          if (!net.has(it.id)) net.set(it.id, [0, null]);
          const x = net.get(it.id);
          x[0] += it.q;
          if (x[1] === null) x[1] = it.p === undefined ? null : it.p;
        }
      }
      let cost = 0;
      for (const [itemId, [q, p]] of net) {
        if (q >= 0) continue;
        let price = p;
        if (price === null) { priceMissing = true; price = 0; }
        const c = -q * price;
        cost += c;
        if (!used.has(itemId)) used.set(itemId, [0, 0]);
        const u = used.get(itemId);
        u[0] += -q;
        u[1] += c;
      }

      const loot = died ? 0 : gain;
      const lost = died ? gain : 0;
      const rowNet = loot - cost;
      cum += rowNet;
      rows.push({
        run_id: r.run_id, delve: b.index, result: b.result === undefined ? null : b.result,
        seconds: fightS, idle_seconds: downS, wall_seconds: fightS + downS,
        pb_seconds: pb,
        vs_pb: pb === null || b.result === 'died' ? null : fightS - pb,
        new_pb: newPb,
        supplies: cost, loot, loot_lost: lost, net: rowNet, cum_net: cum,
        chest: prevChest, chest_skipped: chestSkipped, loot_from_delve: covers,
        damage: b.damage_taken || 0, prayer: b.prayer_used || 0,
      });
    }
    if (fee && rows.length) {
      rows[rows.length - 1].net -= fee;
      rows[rows.length - 1].cum_net -= fee;
    }
    delves = delves.concat(rows);

    // The delve 1 - 8 line and the deep-delve count, from chat or from the record.
    let fullS = null;
    let fullPb = null;
    let fullNew = false;
    let deep = null;
    for (const [, text] of chat) {
      let m = FULL.exec(text);
      if (m) {
        fullS = mmssToSecs(m[1], m[2]);
        if (m[3] !== undefined) {
          fullPb = mmssToSecs(m[3], m[4]);
          bestFull = fullPb;
        } else if (m[5]) {
          fullPb = bestFull;
          fullNew = true;
          bestFull = fullS;
        }
      }
      m = DEEP.exec(text);
      if (m) deep = parseInt(m[1], 10);
    }
    if (fullS === null) {
      for (const line of pbLines) {
        if (line.delve !== FULL_RUN) continue;
        fullS = pyRound(line.duration_s);
        if (line.is_new_pb) {
          fullPb = bestFull;
          fullNew = true;
          bestFull = fullS;
        } else if (line.pb_s !== null && line.pb_s !== undefined) {
          fullPb = pyRound(line.pb_s);
          bestFull = fullPb;
        }
      }
    }
    if (deep === null) deep = r.deep_delves_completed === undefined ? null : r.deep_delves_completed;

    const lastChest = prevChest;
    const sumOf = (f) => rows.reduce((a, x) => a + x[f], 0);
    const totSup = sumOf('supplies');
    const loot = died ? 0 : lastChest;
    const found = detectUniques(r, uniqueIds);
    const depth = r.depth_reached || rows[rows.length - 1].delve;
    summary.push({
      run_id: r.run_id, started_at: r.started_at, ended_at: r.ended_at,
      outcome: died ? 'Died in delve ' + rows[rows.length - 1].delve : 'Claimed after delve ' + depth,
      result: r.outcome, depth,
      fight_seconds: sumOf('seconds'), idle_seconds: sumOf('idle_seconds'),
      total_seconds: sumOf('wall_seconds'),
      supplies: totSup, loot, loot_lost: died ? lastChest : 0, death_fee: fee,
      net: loot - totSup - fee,
      damage_taken: sumOf('damage'), prayer_used: sumOf('prayer'),
      unique: found.map(([k]) => k).join(', ') || null,
      full_run_seconds: fullS, full_run_pb: fullPb, full_run_new_pb: fullNew,
      deep_delves: deep, price_missing: priceMissing,
      plugin_version: r.plugin_version === undefined ? null : r.plugin_version,
    });
    for (const [key, delve] of found) {
      uniques.push({ run_id: r.run_id, key, delve, when: r.ended_at });
    }

    const usedRows = Array.from(used.entries()).sort((a, b) => b[1][1] - a[1][1]);
    for (const [itemId, [q, c]] of usedRows) {
      const [nm, cat] = itemName(items, itemId);
      supplies.push({ run_id: r.run_id, item_id: itemId, item: nm, category: cat, qty: q, gp: c });
    }

    // Some chest reads list the whole chest and some only what that delve added.
    // Take whichever candidate is closest to the final chest value: one boundary's
    // list, the fragment 0.2.1 wrote after a claim, or every list added together.
    let cands = r.boundaries.map((b) => b.loot || []);
    const nxt = n + 1 < raw.length ? raw[n + 1] : null;
    if (nxt && nxt.outcome === 'unknown') {
      const gap = (nxt.start_tick || -99) - (r.end_tick || 0);
      if (gap >= 0 && gap <= 5) cands = cands.concat((nxt.boundaries || []).map((b) => b.loot || []));
    }
    const summed = new Map();
    for (const b of r.boundaries) {
      for (const it of b.loot || []) {
        if (!summed.has(it.id)) summed.set(it.id, { ...it, q: 0 });
        summed.get(it.id).q += it.q;
      }
    }
    cands.push(Array.from(summed.values()));
    const target = r.chest_value_last || lastChest;
    let final = cands[0];
    let bestGap = Math.abs(stackValue(final) - target);
    for (const l of cands) {
      const g = Math.abs(stackValue(l) - target);
      if (g < bestGap) { final = l; bestGap = g; }
    }
    const ordered = final.slice().sort((a, b) => b.q * (b.p || 0) - a.q * (a.p || 0));
    for (const it of ordered) {
      const [nm] = itemName(items, it.id);
      chest.push({
        run_id: r.run_id, item_id: it.id, item: nm, qty: it.q, gp: it.q * (it.p || 0),
        untradeable: it.src === 'untradeable_zero',
        price_missing: it.p === null || it.p === undefined,
        lost: died,
      });
    }
  });

  summary.reverse();
  const gamePbs = Array.from(best.entries()).sort((a, b) => a[0] - b[0])
    .map(([delve, seconds]) => ({ delve, seconds }));
  return {
    run_summary: summary, run_delves: delves, run_supplies: supplies, run_chest: chest,
    run_uniques: uniques, game_pbs: gamePbs,
    totals: [{ runs: summary.length, skipped, full_run_pb: bestFull }],
  };
}
