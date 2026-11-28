// Read run data a visitor pasted or dropped, and trust none of it.
//
// The text is parsed one line at a time with JSON.parse and every record is rebuilt
// field by field from a whitelist, with types and sizes checked. Anything that does
// not fit is dropped and counted, never passed on. Nothing here touches the page:
// what comes out is plain numbers and short strings for the importer.

export const MAX_BYTES = 50 * 1024 * 1024;
const MAX_RUNS = 200000;
const MAX_BOUNDARIES = 2000;
const MAX_STACKS = 500;
const MAX_EVENTS = 20000;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/;
const ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const OUTCOMES = ['claim', 'death', 'logout', 'left', 'unknown'];
const RESULTS = ['cleared', 'died', 'left'];
const SOURCES = ['crafted', 'untradeable_zero', 'missing'];

const isInt = (v) => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 2147483647;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const intOr = (v, d) => (isInt(v) ? v : d);
const numOrNull = (v) => (isNum(v) ? v : null);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);

function stacks(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const s of v.slice(0, MAX_STACKS)) {
    if (!isObj(s) || !isInt(s.id) || s.id < 0 || !isInt(s.q)) continue;
    const item = { id: s.id, q: s.q, p: isInt(s.p) && s.p >= 0 ? s.p : null };
    if (SOURCES.includes(s.src)) item.src = s.src;
    out.push(item);
  }
  return out;
}

function boundary(b, uniqueKeys) {
  if (!isObj(b) || !isInt(b.index) || b.index < 1 || b.index > 100000) return null;
  return {
    index: b.index,
    result: RESULTS.includes(b.result) ? b.result : 'cleared',
    start_tick: intOr(b.start_tick, 0),
    end_tick: intOr(b.end_tick, 0),
    duration_s: isNum(b.duration_s) && b.duration_s >= 0 ? b.duration_s : null,
    idle_s: isNum(b.idle_s) && b.idle_s >= 0 ? b.idle_s : null,
    loot: stacks(b.loot),
    chest_value_gp: isInt(b.chest_value_gp) && b.chest_value_gp >= 0 ? b.chest_value_gp : null,
    chest_not_read: b.chest_not_read === true,
    inventory_diff: stacks(b.inventory_diff),
    equipment_diff: stacks(b.equipment_diff),
    rune_pouch_diff: stacks(b.rune_pouch_diff),
    damage_taken: Math.max(0, intOr(b.damage_taken, 0)),
    prayer_used: Math.max(0, intOr(b.prayer_used, 0)),
    uniques: Array.isArray(b.uniques) ? b.uniques.filter((u) => uniqueKeys.includes(u)).slice(0, 10) : [],
  };
}

function events(v) {
  // Only two kinds are ever read: chat lines and the game's delve timer.
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const e of v) {
    if (out.length >= MAX_EVENTS) break;
    if (!isObj(e) || !isInt(e.tick)) continue;
    if (e.kind === 'chat' && typeof e.detail === 'string') {
      out.push({ kind: 'chat', tick: e.tick, detail: e.detail.slice(0, 300) });
    } else if (e.kind === 'varp' && isInt(e.id) && typeof e.detail === 'string' && /^-?\d{1,10}$/.test(e.detail)) {
      out.push({ kind: 'varp', tick: e.tick, id: e.id, detail: e.detail });
    }
  }
  return out;
}

function pbLines(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const l of v.slice(0, 200)) {
    if (!isObj(l) || !isNum(l.duration_s) || l.duration_s < 0) continue;
    const delve = isInt(l.delve) ? l.delve : (l.delve === '1-8' ? '1-8' : null);
    if (delve === null) continue;
    out.push({
      delve, duration_s: l.duration_s,
      pb_s: isNum(l.pb_s) && l.pb_s >= 0 ? l.pb_s : null,
      is_new_pb: l.is_new_pb === true,
    });
  }
  return out;
}

/** Rebuild one record from the whitelist, or say why it was refused. */
export function cleanRecord(x, bossId, uniqueKeys) {
  if (!isObj(x)) return { error: 'not an object' };
  if (typeof x.run_id !== 'string' || !ID.test(x.run_id)) return { error: 'no usable run_id' };
  if (typeof x.boss === 'string' && x.boss !== bossId) return { error: 'another boss' };
  if (typeof x.started_at !== 'string' || !ISO.test(x.started_at)
    || typeof x.ended_at !== 'string' || !ISO.test(x.ended_at)) return { error: 'no usable times' };
  if (!Array.isArray(x.boundaries)) return { error: 'no delves' };
  const bs = [];
  for (const b of x.boundaries.slice(0, MAX_BOUNDARIES)) {
    const c = boundary(b, uniqueKeys);
    if (c) bs.push(c);
  }
  return {
    record: {
      run_id: x.run_id,
      plugin_version: str(x.plugin_version, 30),
      started_at: x.started_at,
      ended_at: x.ended_at,
      start_tick: intOr(x.start_tick, null),
      end_tick: intOr(x.end_tick, null),
      outcome: OUTCOMES.includes(x.outcome) ? x.outcome : 'unknown',
      depth_reached: isInt(x.depth_reached) && x.depth_reached >= 0 ? x.depth_reached : null,
      death_fee: isInt(x.death_fee) && x.death_fee >= 0 ? x.death_fee : null,
      chest_value_last: isInt(x.chest_value_last) && x.chest_value_last >= 0 ? x.chest_value_last : null,
      deep_delves_completed: isInt(x.deep_delves_completed) && x.deep_delves_completed >= 0
        ? x.deep_delves_completed : null,
      boundaries: bs,
      pb_lines: pbLines(x.pb_lines),
      unknown_events: events(x.unknown_events),
    },
  };
}

/**
 * Parse pasted or dropped text. Accepts the plugin's "Copy run data" text (a header
 * line, then one run per line) and its monthly runs-YYYY-MM.jsonl files (no header).
 * Returns {records, refused, header}; `refused` counts lines by reason.
 */
export function parseText(text, bossId, uniqueKeys) {
  const out = { records: [], refused: {}, header: null };
  const refuse = (why) => { out.refused[why] = (out.refused[why] || 0) + 1; };
  if (typeof text !== 'string') return out;
  if (text.length > MAX_BYTES) throw new Error('too-large');
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    const line = text.slice(start, end).trim();
    start = end + 1;
    if (!line) continue;
    if (out.records.length >= MAX_RUNS) { refuse('over the run limit'); continue; }
    let x;
    try {
      x = JSON.parse(line);
    } catch (e) {
      refuse('not a run record');
      continue;
    }
    if (isObj(x) && 'boss_lab_export' in x && !('run_id' in x)) {
      out.header = {
        plugin_version: str(x.plugin_version, 30),
        runs: isInt(x.runs) ? x.runs : null,
      };
      continue;
    }
    const c = cleanRecord(x, bossId, uniqueKeys);
    if (c.error) refuse(c.error); else out.records.push(c.record);
  }
  return out;
}

/** Add `incoming` to `existing`, keeping one record per run_id. Returns how many were new. */
export function mergeRecords(existing, incoming) {
  const seen = new Set(existing.map((r) => r.run_id));
  let added = 0;
  for (const r of incoming) {
    if (seen.has(r.run_id)) continue;
    seen.add(r.run_id);
    existing.push(r);
    added += 1;
  }
  return added;
}
