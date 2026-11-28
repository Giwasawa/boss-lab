"""Turn Boss Lab run records into the per-run tables the public dashboard shows.

This is the reference for site/js/bosses/doom-of-mokhaiotl/import.js. The two are
compared table by table in engine/tests/test_site_parity.py, so a rule changed here
has to be changed there too.

Every rule came from a real log:

  - Fighting time per delve is the game's own delve timer (varp 4804, ticks x 0.6),
    falling back to the chat line "Delve level: N duration: M:SS", then to the
    boundary's duration_s. From plugin 0.3.0 duration_s is already the game's figure.
  - Plugin 0.2.1 timed a delve jump to jump, so downtime there is the boundary time
    less the fight. From 0.3.0 it is idle_s, the gap before the next delve.
  - Loot per delve is how much the chest value grew since the last reading. A chest
    the player never opened has no reading, so its loot shows on the next one read.
  - Supplies are what left the inventory, the equipment or the rune pouch, at the
    price logged, netted per item across the three so a weapon swap is not a cost.
  - A record that ended neither in a claim nor a death is skipped and counted. In
    0.2.1 those are the fragment written after a claim and "entered and left".
  - A new personal best is worded "(new personal best)" with no "Personal best:" part,
    so it is compared with the best the game last reported for that delve.
"""
import re

TICK = 0.6
LEVEL_DURATION_VARP = 4804

TAG = re.compile(r"@[a-z_]+@|<[^>]*>")
NEWPB = re.compile(r"Delve level: (\d+) duration: (\d+):(\d\d) \(new personal best\)")
DUR = re.compile(r"Delve level: (\d+) duration: (\d+):(\d\d)\. Personal best: (\d+):(\d\d)")
FULL = re.compile(r"Delve level 1 - 8 duration: (\d+):(\d\d)"
                  r"(?:\. Personal best: (\d+):(\d\d)| \((new personal best)\))?")
DEEP = re.compile(r"Deep delves completed: (\d+)")
FEE = re.compile(r"Payment has been taken from your bank: ([\d,]+) x Coins")
PET_LINES = ("You have a funny feeling like you're being followed",
             "You feel something weird sneaking into your backpack")
FULL_RUN = "1-8"


def clean(s):
    """Strip the game's colour markers: "@mes_hl_red@0:43</col>" becomes "0:43"."""
    return TAG.sub("", s or "")


def item_name(items, item_id):
    """(name, category) for an item id. Unknown ids say so rather than guessing."""
    entry = items.get(str(item_id))
    if entry:
        return entry["name"], entry.get("category") or "Other"
    return "Item %d" % item_id, "Other"


def detect_uniques(r, unique_ids):
    """[(key, delve)] for each unique in a run, at the first delve it showed in.

    Three sources: the plugin's own `uniques` field, a unique's item id in the chest,
    and the pet messages. A chest unique only counts on a claim, since a death
    forfeits the chest. The pet counts either way.
    """
    chat = [(e["tick"], clean(e.get("detail")))
            for e in r.get("unknown_events") or [] if e.get("kind") == "chat"]
    seen, out = set(), []
    bs = r.get("boundaries") or []
    for n, b in enumerate(bs):
        hi = bs[n + 1]["start_tick"] - 1 if n + 1 < len(bs) else b["end_tick"] + 5
        keys = list(b.get("uniques") or [])
        keys += [unique_ids[str(it["id"])] for it in b.get("loot") or []
                 if str(it["id"]) in unique_ids]
        keys += ["pet" for t, txt in chat
                 if b["start_tick"] <= t <= hi and txt.startswith(PET_LINES)]
        for k in keys:
            if k in seen or (k != "pet" and r.get("outcome") != "claim"):
                continue
            seen.add(k)
            out.append((k, b["index"]))
    return out


def _secs(m, s):
    return int(m) * 60 + int(s)


def _stack_value(stacks):
    return sum(it["q"] * (it.get("p") or 0) for it in stacks)


def import_runs(records, items, unique_ids):
    """Build the run tables from run records.

    records:    run records, already de-duplicated by run_id
    items:      {"<item id>": {"name": ..., "category": ...}}
    unique_ids: {"<item id>": unique key}
    """
    raw = sorted(records, key=lambda r: r["started_at"])
    summary, delves, supplies, chest, uniques = [], [], [], [], []
    best = {}          # delve -> PB seconds as last reported by the game, across runs
    best_full = None   # the same for the delve 1 - 8 line
    skipped = 0
    for n, r in enumerate(raw):
        if r.get("outcome") not in ("claim", "death") or not r.get("boundaries"):
            skipped += 1
            continue
        ev = r.get("unknown_events") or []
        timer = [e for e in ev
                 if e.get("kind") == "varp" and e.get("id") == LEVEL_DURATION_VARP
                 and e.get("detail") not in (None, "0")]
        chat = [(e["tick"], clean(e.get("detail"))) for e in ev if e.get("kind") == "chat"]
        pb_lines = r.get("pb_lines") or []

        fee = 0
        for _, text in chat:
            m = FEE.search(text)
            if m:
                fee += int(m.group(1).replace(",", ""))
        if r.get("death_fee") is not None:      # 0.3.0+ logs it directly
            fee = r["death_fee"]
        died = r["outcome"] == "death"

        prev_chest, cum, used = 0, 0, {}
        unread_from = None
        price_missing = False
        rows = []
        for b in r["boundaries"]:
            lo, hi = b["start_tick"], b["end_tick"]
            wall = float(b.get("duration_s") or 0)
            ticks = [e for e in timer if lo <= e["tick"] <= hi]
            fight, pb, new_pb = None, None, False
            if ticks:
                fight = int(ticks[-1]["detail"]) * TICK
            for tick, text in chat:
                if not (lo <= tick <= hi):
                    continue
                m = DUR.search(text)
                if m and int(m.group(1)) == b["index"]:
                    if fight is None:
                        fight = _secs(m.group(2), m.group(3))
                    pb = _secs(m.group(4), m.group(5))
                    best[b["index"]] = pb
                m = NEWPB.search(text)
                if m and int(m.group(1)) == b["index"]:
                    # Compared against the best it beat, which then becomes the best.
                    secs = _secs(m.group(2), m.group(3))
                    if fight is None:
                        fight = secs
                    pb, new_pb = best.get(b["index"]), True
                    best[b["index"]] = secs
            if pb is None and not new_pb:
                # Capture mode was off, so there is no chat to read. The plugin parsed
                # the same line itself and kept the result.
                for line in pb_lines:
                    if line.get("delve") != b["index"]:
                        continue
                    if line.get("is_new_pb"):
                        pb, new_pb = best.get(b["index"]), True
                        best[b["index"]] = int(round(line["duration_s"]))
                    elif line.get("pb_s") is not None:
                        pb = int(round(line["pb_s"]))
                        best[b["index"]] = pb
            if fight is None:
                fight = wall
            fight_s = int(round(fight))
            down_s = max(0, int(round(max(wall - fight, b.get("idle_s") or 0))))

            chest_now = b.get("chest_value_gp")
            gain = 0 if chest_now is None else max(0, chest_now - prev_chest)
            cleared = b.get("result") == "cleared"
            if chest_now is None:
                chest_skipped = cleared
                covers = None
                if cleared and unread_from is None:
                    unread_from = b["index"]
            else:
                prev_chest = chest_now
                chest_skipped = False
                covers = unread_from if unread_from is not None else b["index"]
                unread_from = None

            # Net each item across the three, so a swap (inventory -1, gear +1) is free.
            net = {}
            for key in ("inventory_diff", "equipment_diff", "rune_pouch_diff"):
                for it in b.get(key) or []:
                    x = net.setdefault(it["id"], [0, None])
                    x[0] += it["q"]
                    if x[1] is None:
                        x[1] = it.get("p")
            cost = 0
            for item_id, (q, price) in net.items():
                if q >= 0:
                    continue
                if price is None:
                    price_missing = True
                    price = 0
                c = -q * price
                cost += c
                u = used.setdefault(item_id, [0, 0])
                u[0] += -q
                u[1] += c

            loot, lost = (0, gain) if died else (gain, 0)
            row_net = loot - cost
            cum += row_net
            rows.append({
                "run_id": r["run_id"], "delve": b["index"], "result": b.get("result"),
                "seconds": fight_s, "idle_seconds": down_s,
                "wall_seconds": fight_s + down_s,
                "pb_seconds": pb,
                "vs_pb": None if pb is None or b.get("result") == "died" else fight_s - pb,
                "new_pb": new_pb,
                "supplies": cost, "loot": loot, "loot_lost": lost,
                "net": row_net, "cum_net": cum,
                "chest": prev_chest, "chest_skipped": chest_skipped,
                "loot_from_delve": covers,
                "damage": b.get("damage_taken") or 0, "prayer": b.get("prayer_used") or 0,
            })
        if fee and rows:
            rows[-1]["net"] -= fee
            rows[-1]["cum_net"] -= fee
        delves += rows

        # The delve 1 - 8 line and the deep-delve count, from chat or from the record.
        full_s, full_pb, full_new, deep = None, None, False, None
        for _, text in chat:
            m = FULL.search(text)
            if m:
                full_s = _secs(m.group(1), m.group(2))
                if m.group(3) is not None:
                    full_pb = _secs(m.group(3), m.group(4))
                    best_full = full_pb
                elif m.group(5):
                    full_pb, full_new = best_full, True
                    best_full = full_s
            m = DEEP.search(text)
            if m:
                deep = int(m.group(1))
        if full_s is None:
            for line in pb_lines:
                if line.get("delve") != FULL_RUN:
                    continue
                full_s = int(round(line["duration_s"]))
                if line.get("is_new_pb"):
                    full_pb, full_new = best_full, True
                    best_full = full_s
                elif line.get("pb_s") is not None:
                    full_pb = int(round(line["pb_s"]))
                    best_full = full_pb
        if deep is None:
            deep = r.get("deep_delves_completed")

        last_chest = prev_chest
        tot_sup = sum(x["supplies"] for x in rows)
        loot = 0 if died else last_chest
        found = detect_uniques(r, unique_ids)
        depth = r.get("depth_reached") or rows[-1]["delve"]
        summary.append({
            "run_id": r["run_id"], "started_at": r["started_at"], "ended_at": r["ended_at"],
            "outcome": ("Died in delve %d" % rows[-1]["delve"]) if died
                       else ("Claimed after delve %d" % depth),
            "result": r["outcome"], "depth": depth,
            "fight_seconds": sum(x["seconds"] for x in rows),
            "idle_seconds": sum(x["idle_seconds"] for x in rows),
            "total_seconds": sum(x["wall_seconds"] for x in rows),
            "supplies": tot_sup, "loot": loot,
            "loot_lost": last_chest if died else 0, "death_fee": fee,
            "net": loot - tot_sup - fee,
            "damage_taken": sum(x["damage"] for x in rows),
            "prayer_used": sum(x["prayer"] for x in rows),
            "unique": ", ".join(k for k, _ in found) or None,
            "full_run_seconds": full_s, "full_run_pb": full_pb, "full_run_new_pb": full_new,
            "deep_delves": deep, "price_missing": price_missing,
            "plugin_version": r.get("plugin_version"),
        })
        for key, delve in found:
            uniques.append({"run_id": r["run_id"], "key": key, "delve": delve,
                            "when": r["ended_at"]})

        for item_id, (q, c) in sorted(used.items(), key=lambda kv: -kv[1][1]):
            nm, cat = item_name(items, item_id)
            supplies.append({"run_id": r["run_id"], "item_id": item_id, "item": nm,
                             "category": cat, "qty": q, "gp": c})

        # Some chest reads list the whole chest and some only what that delve added.
        # Take whichever candidate is closest to the final chest value: one boundary's
        # list, the fragment 0.2.1 wrote after a claim, or every list added together.
        cands = [b.get("loot") or [] for b in r["boundaries"]]
        nxt = raw[n + 1] if n + 1 < len(raw) else None
        if (nxt and nxt.get("outcome") == "unknown"
                and 0 <= (nxt.get("start_tick") or -99) - (r.get("end_tick") or 0) <= 5):
            cands += [b.get("loot") or [] for b in nxt.get("boundaries") or []]
        summed = {}
        for b in r["boundaries"]:
            for it in b.get("loot") or []:
                x = summed.setdefault(it["id"], dict(it, q=0))
                x["q"] += it["q"]
        cands.append(list(summed.values()))
        target = r.get("chest_value_last") or last_chest
        final = min(cands, key=lambda l: abs(_stack_value(l) - target))
        for it in sorted(final, key=lambda it: -(it["q"] * (it.get("p") or 0))):
            nm, _ = item_name(items, it["id"])
            chest.append({"run_id": r["run_id"], "item_id": it["id"], "item": nm,
                          "qty": it["q"], "gp": it["q"] * (it.get("p") or 0),
                          "untradeable": it.get("src") == "untradeable_zero",
                          "price_missing": it.get("p") is None,
                          "lost": died})

    summary.reverse()
    game_pbs = [{"delve": d, "seconds": s} for d, s in sorted(best.items())]
    return {
        "run_summary": summary, "run_delves": delves, "run_supplies": supplies,
        "run_chest": chest, "run_uniques": uniques, "game_pbs": game_pbs,
        "totals": [{"runs": len(summary), "skipped": skipped,
                    "full_run_pb": best_full}],
    }
