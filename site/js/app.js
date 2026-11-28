// The dashboard page: take run data in, work everything out in this browser tab,
// and draw it.
//
// Three promises this file keeps, because they are the page's whole privacy story:
//   - nothing is sent anywhere: the only requests are for the page's own files
//   - a visitor's data reaches the page only as text nodes, never as HTML
//   - nothing is kept on the device unless the "remember" box is ticked

import { parseText, mergeRecords, cleanRecord, MAX_BYTES } from './core/load.js';
import { buildHistory } from './core/history.js';
import { Scoreboard } from './core/scoreboard.js';
import { importRuns } from './bosses/doom-of-mokhaiotl/import.js';
import { DoomTables } from './bosses/doom-of-mokhaiotl/tables.js';
import { $, h, clear, gp, signedGp, pct, mmss, int, when } from './ui/dom.js';
import { lineChart, columnChart, emptyChart } from './ui/charts.js';

// One boss today. Another slots in as a folder under js/bosses/, a file under data/
// and a sample, the same way the plugin's bosses/<id> does.
const BOSS = {
  id: 'doom-of-mokhaiotl',
  data: 'data/doom-of-mokhaiotl.json',
  sample: 'sample/doom-of-mokhaiotl.txt',
  importRuns,
  Tables: DoomTables,
};
const STORE_KEY = 'boss-lab:' + BOSS.id + ':v1';
const COLORS = { gold: '#ff981f', yellow: '#ffe139', green: '#3fd13f', cyan: '#3cd5e0', red: '#e0442a', grey: '#7d6f5a' };
const SERIES = [COLORS.gold, COLORS.yellow, COLORS.green, COLORS.cyan, COLORS.red];
const DEPTHS = [7, 8, 9, 10];
const SHORT = { cloth: 'Cloth', eye: 'Eye of Ayak', treads: 'Treads', pet: 'Pet' };
const PB_TIME = /^\d{1,2}:[0-5]\d$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

const state = {
  ref: null,
  records: [],
  baseline: null,
  sample: false,
  depth: 8,
  mode: 'cum',
  runId: null,
  view: null,
};

// ---------------------------------------------------------------- status
function say(text, bad) {
  const el = $('status');
  el.textContent = text || '';
  el.className = 'status' + (bad ? ' bad' : '');
}

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

/** "first start to last start" of a batch, so a stale or cut-off paste is obvious. */
function span(records) {
  const times = records.map((r) => r.started_at).sort();
  return times.length > 1 ? when(times[0]) + ' to ' + when(times[times.length - 1]) : when(times[0]);
}

// ---------------------------------------------------------------- storage
function remembering() {
  return $('remember').checked;
}

function save() {
  if (!remembering() || state.sample) return;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ baseline: state.baseline, records: state.records }));
  } catch (e) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ baseline: state.baseline, records: [] }));
      say('Your runs are too large for this browser to remember, so only the scoreboard was saved. Paste your run data again next time.', true);
    } catch (e2) {
      say('This browser would not let the page remember anything.', true);
    }
  }
}

function forgetStored() {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch (e) {
    // Nothing was stored if storage is unavailable.
  }
}

function restore() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORE_KEY);
  } catch (e) {
    return;
  }
  if (!raw) return;
  // What comes back from storage is checked exactly like a pasted file.
  try {
    const x = JSON.parse(raw);
    const keys = uniqueKeys();
    for (const r of Array.isArray(x.records) ? x.records : []) {
      const c = cleanRecord(r, BOSS.id, keys);
      if (c.record) mergeRecords(state.records, [c.record]);
    }
    state.baseline = cleanBaseline(x.baseline);
    $('remember').checked = true;
  } catch (e) {
    forgetStored();
  }
}

// ---------------------------------------------------------------- baseline
const uniqueKeys = () => state.ref.uniques.map((u) => u.key);

/** Check a baseline's shape, whether it came from the form or from storage. */
function cleanBaseline(b) {
  if (!b || typeof b !== 'object' || typeof b.as_of !== 'string' || !ISO.test(b.as_of)) return null;
  const count = (v) => (Number.isInteger(v) && v >= 0 && v <= 10000000 ? v : 0);
  if (!Array.isArray(b.c) || b.c.length !== 8) return null;
  const pb = [];
  for (let i = 0; i < 9; i++) {
    const t = Array.isArray(b.pb) ? b.pb[i] : null;
    pb.push(typeof t === 'string' && PB_TIME.test(t) ? t : '-');
  }
  const keys = uniqueKeys();
  const uniques = [];
  for (const u of Array.isArray(b.uniques) ? b.uniques.slice(0, 200) : []) {
    if (u && keys.includes(u.item)) uniques.push({ item: u.item, delve: null });
  }
  return { as_of: b.as_of, c: b.c.map(count), c8p: count(b.c8p), pb, uniques };
}

function buildBaselineForm() {
  const rows = $('baseline-rows');
  for (let i = 1; i <= 9; i++) {
    const label = i === 9 ? 'Level 8+' : 'Level ' + i;
    rows.append(h('tr', null,
      h('td', null, label),
      h('td', null, h('input', { type: 'number', min: 0, max: 10000000, step: 1, inputmode: 'numeric', id: 'bl-c' + i, 'aria-label': label + ' completions' })),
      h('td', null, h('input', { type: 'text', inputmode: 'numeric', placeholder: 'm:ss', maxlength: 5, id: 'bl-pb' + i, 'aria-label': label + ' best time' }))));
  }
  const grid = $('baseline-uniques');
  for (const u of state.ref.uniques) {
    grid.append(h('label', { class: 'field' }, (u.is_pet ? 'Dom (pet)' : u.name) + ' already owned',
      h('input', { type: 'number', min: 0, max: 50, step: 1, value: 0, inputmode: 'numeric', id: 'bl-u-' + u.key })));
  }
  setFormTime(new Date());
}

function setFormTime(d) {
  const p = (n) => String(n).padStart(2, '0');
  $('baseline-when').value = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function fillBaselineForm() {
  const b = state.baseline;
  if (!b) return;
  for (let i = 1; i <= 8; i++) $('bl-c' + i).value = b.c[i - 1];
  $('bl-c9').value = b.c8p;
  for (let i = 1; i <= 9; i++) $('bl-pb' + i).value = b.pb[i - 1] === '-' ? '' : b.pb[i - 1];
  for (const k of uniqueKeys()) $('bl-u-' + k).value = b.uniques.filter((u) => u.item === k).length;
  setFormTime(new Date(b.as_of));
}

function readBaselineForm() {
  const num = (id) => {
    const v = parseInt($(id).value, 10);
    return Number.isInteger(v) && v >= 0 ? v : 0;
  };
  const c = [];
  for (let i = 1; i <= 8; i++) c.push(num('bl-c' + i));
  const pb = [];
  for (let i = 1; i <= 9; i++) {
    const t = $('bl-pb' + i).value.trim();
    if (t && !PB_TIME.test(t)) return { error: 'Best times look like 1:23. Check level ' + (i === 9 ? '8+' : i) + '.' };
    pb.push(t || '-');
  }
  const at = new Date($('baseline-when').value);
  if (Number.isNaN(at.getTime())) return { error: 'Say when you read the scoreboard.' };
  const uniques = [];
  for (const k of uniqueKeys()) {
    for (let n = Math.min(50, num('bl-u-' + k)); n > 0; n--) uniques.push({ item: k, delve: null });
  }
  if (!c.some((v) => v > 0)) return { error: 'Fill in at least the completions for level 1.' };
  return { baseline: cleanBaseline({ as_of: at.toISOString().slice(0, 19) + 'Z', c, c8p: num('bl-c9'), pb, uniques }) };
}

// ---------------------------------------------------------------- taking data in
function takeTexts(texts, opts) {
  const sample = Boolean(opts && opts.sample);
  const keys = uniqueKeys();
  let parsed = 0;
  let refused = 0;
  const incoming = [];
  try {
    for (const text of texts) {
      const out = parseText(text, BOSS.id, keys);
      parsed += out.records.length;
      for (const k of Object.keys(out.refused)) refused += out.refused[k];
      mergeRecords(incoming, out.records);
    }
  } catch (e) {
    say('That is more than 50 MB, which is too large to read here.', true);
    return;
  }
  if (!parsed) {
    say("That doesn't look like Boss Lab run data. In RuneLite, open the Boss Lab panel, click Copy run data, then paste here.", true);
    return;
  }
  // Real data replaces the sample; the sample never mixes with real runs.
  if (state.sample !== sample || sample) state.records = [];
  if (sample) state.baseline = null;
  state.sample = sample;
  const added = mergeRecords(state.records, incoming);
  const already = incoming.length - added;
  const isRun = (r) => (r.outcome === 'claim' || r.outcome === 'death') && r.boundaries.length;
  const runs = state.records.filter(isRun).length;
  let msg = sample ? 'Showing invented sample runs. Paste your own data to replace them.'
    : 'Read ' + plural(incoming.length, 'record') + ' (' + span(incoming) + '), ' + added + ' new. Now showing ' + plural(runs, 'run')
      + (state.records.length - runs ? ', with ' + plural(state.records.length - runs, 'record') + ' not counted as runs (listed under Your runs).' : '.');
  if (refused) msg += ' ' + plural(refused, 'line') + ' skipped as not run records.';
  say(msg, false);
  state.runId = null;
  save();
  refresh();
}

async function readFile(file) {
  if (file.size > MAX_BYTES) throw new Error('too-large');
  if (!/\.gz$/i.test(file.name)) return file.text();
  if (typeof DecompressionStream === 'undefined') throw new Error('no-gzip');
  // Decompress with a running total, so a small file cannot expand without limit.
  const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > MAX_BYTES) {
      await reader.cancel();
      throw new Error('too-large');
    }
  }
  return text + decoder.decode();
}

async function takeFiles(files) {
  const list = Array.from(files || []).slice(0, 200);
  if (!list.length) return;
  const texts = [];
  for (const f of list) {
    try {
      texts.push(await readFile(f));
    } catch (e) {
      if (e.message === 'too-large') say('One of those files is more than 50 MB, which is too large to read here.', true);
      else if (e.message === 'no-gzip') say('This browser cannot open .gz files. Use Copy run data in the plugin instead.', true);
      else say('One of those files could not be read.', true);
      return;
    }
  }
  takeTexts(texts);
}

async function takeFolder() {
  let dir;
  try {
    dir = await window.showDirectoryPicker({ mode: 'read' });
  } catch (e) {
    return; // the visitor closed the picker
  }
  const files = [];
  try {
    for await (const entry of dir.values()) {
      if (entry.kind === 'file' && /^runs-\d{4}-\d\d\.jsonl(\.gz)?$/.test(entry.name)) files.push(await entry.getFile());
    }
  } catch (e) {
    say('That folder could not be read.', true);
    return;
  }
  if (!files.length) {
    say('No run logs in that folder. They are named runs-YYYY-MM.jsonl, in .runelite/plugin-data/boss-lab/' + BOSS.id + '.', true);
    return;
  }
  takeFiles(files);
}

// ---------------------------------------------------------------- working it out
function compute() {
  const tables = BOSS.importRuns(state.records, state.ref.items, state.ref.unique_ids);
  const hasRuns = tables.run_summary.length > 0;
  if (!hasRuns && !state.baseline) return { tables, odds: null, hasRuns };
  const history = buildHistory(state.baseline, tables, state.records);
  const sb = new Scoreboard(history.snapshots, history.uniques, state.ref.cap);
  return { tables, history, odds: new BOSS.Tables(state.ref).tables(sb), hasRuns };
}

function refresh() {
  // If anything in the data trips the sums or the drawing, say so. A silent failure
  // would leave the old figures on screen looking as if the new data were in them.
  try {
    state.view = compute();
    render();
  } catch (e) {
    say('Something in this data could not be worked out, so what is shown may be out of date. Detail: '
      + String(e && e.message ? e.message : e).slice(0, 160), true);
  }
}

// ---------------------------------------------------------------- drawing
function tile(label, big, sub, cls, icon) {
  return h('div', { class: 'tile' },
    h('span', { class: 'lbl' }, label),
    h('span', { class: 'big' + (cls ? ' ' + cls : '') }, big),
    sub ? h('span', { class: 'sub' }, sub) : null,
    icon ? h('img', { class: 'tile-icon' + (icon[2] ? ' ' + icon[2] : ''), src: 'img/' + icon[0] + '.png', alt: icon[1], width: 72, height: 72, loading: 'lazy' }) : null);
}

function legend(el, entries) {
  clear(el);
  for (const [color, text] of entries) {
    const sw = h('i');
    sw.style.background = color;
    el.append(h('span', null, sw, text));
  }
}

function segs() {
  for (const el of document.querySelectorAll('[data-seg]')) {
    clear(el);
    const kind = el.getAttribute('data-seg');
    const options = kind === 'depth'
      ? DEPTHS.map((d) => [d, 'Delve ' + d + ' runs'])
      : [['cum', 'Counting your clears so far'], ['fresh', 'Future runs only']];
    for (const [value, text] of options) {
      const b = h('button', { type: 'button', 'aria-pressed': String(state[kind] === value) }, text);
      b.addEventListener('click', () => {
        state[kind] = value;
        render();
      });
      el.append(b);
    }
  }
}

function renderHeader(v) {
  const head = $('headline');
  const sub = $('headline-sub');
  const chip = $('data-chip');
  const n = v.tables.run_summary.length;
  chip.textContent = state.sample ? 'Sample data' : n ? plural(n, 'run') + ' loaded' : state.baseline ? 'Scoreboard only' : 'Nothing loaded';
  chip.className = 'chip' + (state.sample ? ' next' : n || state.baseline ? ' ok' : '');
  $('howto').hidden = n > 0 && !state.sample;
  if (!v.odds) {
    head.textContent = "Your Doom of Mokhaiotl runs, from the Boss Lab plugin: drop odds, how dry you are, personal bests, and where each run's time and money went.";
    sub.textContent = '';
    return;
  }
  const s = v.odds.summary[0];
  clear(head).append(
    'Your clears have rolled for ', h('b', null, s.expected_uniques.toFixed(2)), ' uniques on average and you have ',
    h('b', null, s.owned_uniques ? String(s.owned_uniques) : 'none'), '. ', h('b', null, pct(s.next_target_chance)),
    ' of players with your clears would already have ' + (s.owned_uniques ? (s.owned_uniques + 1) + ' or more.' : 'one.'));
  const rows = v.tables.run_summary;
  const bits = [];
  if (rows.length) bits.push(plural(rows.length, 'run') + ' logged by the plugin, ' + when(rows[rows.length - 1].started_at) + ' to ' + when(rows[0].started_at));
  const skipped = v.tables.totals[0].skipped;
  if (skipped) bits.push(plural(skipped, 'record') + ' not counted as runs, listed under Your runs');
  sub.textContent = bits.join(' · ');
}

function renderBaselineNote(v) {
  const note = $('baseline-note');
  if (state.baseline) {
    const counted = v.history ? v.history.snapshots.length - 1 : 0;
    note.textContent = 'Using your scoreboard as read on ' + when(state.baseline.as_of) + ', with '
      + plural(counted, 'plugin run') + ' since then added on top.';
  } else if (v.hasRuns) {
    note.textContent = 'The odds below count only the runs the plugin logged. Add your scoreboard above to count everything before it.';
  } else {
    note.textContent = '';
  }
}

function renderTiles(v) {
  const el = clear($('tiles'));
  const s = v.odds.summary[0];
  const rows = v.tables.run_summary;
  if (rows.length) {
    const claims = rows.filter((r) => r.result === 'claim');
    const earned = claims.reduce((a, r) => a + r.loot, 0);
    const supplies = rows.reduce((a, r) => a + r.supplies, 0);
    const fees = rows.reduce((a, r) => a + r.death_fee, 0);
    el.append(tile('Total earned', gp(earned), plural(claims.length, 'chest') + ' claimed, in plugin runs', null, ['coins', 'Coins']));
    el.append(tile('Total spent', gp(supplies + fees), 'Supplies ' + gp(supplies) + ' · gravestone fees ' + gp(fees), 'neg', ['coins', 'Coins', 'spent']));
  } else {
    el.append(tile('Total earned', '—', 'Needs runs logged by the plugin', null, ['coins', 'Coins']));
    el.append(tile('Total spent', '—', 'Needs runs logged by the plugin', null, ['coins', 'Coins', 'spent']));
  }
  el.append(tile('Runs (delve 1 clears)', int(s.runs), state.baseline ? plural(rows.length, 'run') + ' logged by the plugin' : null, null, ['doom', 'Doom of Mokhaiotl']));
  el.append(tile('Delve 7 clears', int(s.d7), null, null, ['skull', 'Skull']));
  el.append(tile('Delve 8 clears', int(s.d8), null, null, ['skull', 'Skull', 'red']));
  el.append(tile('Delve 8+ clears', int(s.d8p), 'Deep delves past 8, at the best rates', null, ['skull', 'Skull', 'deep']));
  const full = v.tables.totals[0].full_run_pb;
  el.append(tile('PBs for delves 1 to 7 added up', mmss(s.pb17),
    '1 to 8: ' + mmss(s.pb18) + (full !== null ? ' · best 1 to 8 in one run: ' + mmss(full) : ''), null, ['stopwatch', 'Stopwatch']));
}

function renderDrops(v) {
  const el = clear($('drop-items'));
  const s = v.odds.summary[0];
  state.ref.uniques.forEach((u, i) => {
    const r = v.odds.board[i];
    const got = r.owned > 0;
    el.append(h('div', { class: 'item' + (got ? ' got' : '') },
      h('img', { class: 'item-icon', src: 'img/' + u.key + '.png', alt: '', width: 72, height: 72, loading: 'lazy' }),
      h('span', { class: 'lbl' }, r.target),
      h('span', { class: 'big' }, pct(r.chance)),
      h('span', { class: 'sub' }, got ? 'for your ' + r.copy : 'for your first'),
      h('span', { class: 'chip' + (got ? ' ok' : '') }, got ? 'Got it' + (r.owned > 1 ? ' ×' + r.owned : '') : 'Missing')));
  });
  el.append(h('div', { class: 'item' },
    h('span', { class: 'badge', 'aria-hidden': 'true' }, '?'),
    h('span', { class: 'lbl' }, s.next_target),
    h('span', { class: 'big' }, pct(s.next_target_chance)),
    h('span', { class: 'sub' }, 'cloth, eye or treads'),
    h('span', { class: 'chip next' }, 'You have ' + s.owned_uniques)));
}

function renderDry(v) {
  const s = v.odds.summary[0];
  const depth = state.depth;
  const dry = v.odds.dry.filter((r) => r.depth === depth);
  const miles = v.odds.milestones.filter((r) => r.depth === depth);
  const at100 = dry[dry.length - 1];
  const m = miles[0];
  clear($('dry-lede')).append(
    'You have ', h('b', null, plural(s.owned_uniques, 'unique')), ' and your clears expect ',
    h('b', null, s.expected_uniques.toFixed(2)), '. Expected unique number ', h('b', null, String(m.expected_uniques)),
    ' arrives after ', h('b', null, int(m.runs)), ' more delve ' + depth + ' runs.');

  const gauge = clear($('dry-gauge'));
  gauge.setAttribute('aria-label', pct(s.players_ahead) + ' of players with your clears have more uniques than you; after 100 more delve '
    + depth + ' runs with no drop that would be ' + pct(at100.ahead_if_no_drop));
  const now = h('span', { class: 'gauge-mark' });
  now.style.left = (s.players_ahead * 100) + '%';
  const ghost = h('span', { class: 'gauge-mark ghost' });
  ghost.style.left = (at100.ahead_if_no_drop * 100) + '%';
  gauge.append(now, ghost);

  const chips = h('span', { class: 'dry-chips' },
    h('span', { class: 'dry-chip' }, 'Any unique (' + s.owned_uniques + ') ', h('b', null, pct(at100.dry_any))));
  state.ref.uniques.forEach((u, i) => {
    chips.append(h('span', { class: 'dry-chip' }, SHORT[u.key] + ' (' + v.odds.board[i].owned + ') ', h('b', null, pct(at100['dry_' + u.key]))));
  });
  clear($('dry-legend')).append(
    h('span', null, 'Now (solid mark): ', h('b', null, pct(s.players_ahead)), ' of players with your clears have more uniques than you.'),
    h('span', null, 'After 100 more delve ' + depth + ' runs with no drop (dashed mark): ', h('b', null, pct(at100.ahead_if_no_drop)), '.'),
    h('span', null, 'Chance of still having what you have now after those 100 runs, with what you own in brackets:'),
    chips);

  legend($('dry-chart-legend'), [[COLORS.gold, 'Expected uniques'], [COLORS.green, 'Uniques you have']]);
  const top = Math.max(at100.expected, s.owned_uniques) * 1.1 + 0.1;
  lineChart($('dry-chart'), {
    ariaLabel: 'Expected uniques over the next 100 delve ' + depth + ' runs, rising from ' + dry[0].expected.toFixed(2)
      + ' to ' + at100.expected.toFixed(2) + ', against the ' + s.owned_uniques + ' you have',
    height: 280, xDomain: [0, 100], yDomain: [0, top],
    xFormat: (x) => '+' + x, yFormat: (y) => y.toFixed(1), xLabel: 'More delve ' + depth + ' runs',
    marks: miles.filter((r) => r.runs <= 100).map((r) => ({ x: r.runs, color: COLORS.yellow, label: 'Expected unique number ' + r.expected_uniques + ' after ' + r.runs + ' more runs' })),
    series: [
      { label: 'Expected uniques', color: COLORS.gold, points: dry.map((r) => [r.runs, r.expected]) },
      { label: 'Uniques you have', color: COLORS.green, dash: '6 4', points: [[0, s.owned_uniques], [100, s.owned_uniques]] },
    ],
  });
}

function potion(name, qty) {
  // Potions are logged against the four-dose item and counted in doses.
  const m = /^(.*)\(\d\)$/.exec(name);
  return m ? [m[1].trim(), plural(qty, 'dose')] : [name, int(qty)];
}

function renderRuns(v) {
  const rows = v.tables.run_summary;
  renderNotCounted();
  $('runs-body').hidden = !rows.length;
  $('runs-chip').textContent = state.sample ? 'Sample data' : plural(rows.length, 'run') + ', newest first';
  $('runs-chip').className = 'chip' + (state.sample ? ' next' : '');
  if (!rows.length) {
    $('runs-note').textContent = 'No plugin runs loaded yet. Paste your run data above to see each run broken down.';
    return;
  }
  $('runs-note').textContent = "Pick a run to see its breakdown. Fighting is the game's own delve timer. Downtime is everything between delves: looting, restoring and jumping down.";
  if (!rows.some((r) => r.run_id === state.runId)) state.runId = rows[0].run_id;

  const body = clear($('run-list').tBodies[0]);
  for (const r of rows) {
    const died = r.result === 'death';
    const tr = h('tr', { tabindex: 0, class: r.run_id === state.runId ? 'sel' : null, 'aria-selected': String(r.run_id === state.runId) },
      h('td', null, when(r.started_at)),
      h('td', { class: 'text' + (died ? ' died' : '') }, r.outcome),
      h('td', null, mmss(r.total_seconds)),
      h('td', { class: died ? 'lost' : null }, gp(died ? r.loot_lost : r.loot)),
      h('td', null, gp(r.supplies)),
      h('td', { class: r.net < 0 ? 'neg' : 'pos' }, signedGp(r.net)),
      h('td', { class: 'text' }, r.unique ? r.unique.split(', ').map((k) => SHORT[k] || k).join(', ') : ''));
    const pick = () => {
      state.runId = r.run_id;
      renderRuns(state.view);
    };
    tr.addEventListener('click', pick);
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pick();
        const again = $('run-list').querySelector('tr.sel');
        if (again) again.focus();
      }
    });
    body.append(tr);
  }
  renderRun(v, rows.find((r) => r.run_id === state.runId));
}

/** Why a record is not shown as a run, in words. */
function whyNotCounted(r) {
  if (!r.boundaries.length) return 'Entered and left before any delve was fought';
  if (r.outcome === 'unknown' && /^0\.2\./.test(r.plugin_version || '')) return 'Leftover record plugin 0.2.1 wrote after a claim';
  if (r.boundaries.every((b) => b.result === 'left')) return 'Left during delve ' + r.boundaries[0].index + ' without clearing it';
  return 'Ended without a claim or a death (logged out or left)';
}

/** Every record that is not a run, so nothing a player loaded goes missing silently. */
function renderNotCounted() {
  const rest = state.records
    .filter((r) => (r.outcome !== 'claim' && r.outcome !== 'death') || !r.boundaries.length)
    .sort((a, b) => (a.started_at < b.started_at ? 1 : -1));
  $('not-counted').hidden = !rest.length;
  if (!rest.length) return;
  $('not-counted-title').textContent = plural(rest.length, 'record') + ' not counted as ' + (rest.length === 1 ? 'a run' : 'runs');
  const body = clear($('not-counted-list').tBodies[0]);
  for (const r of rest) {
    const cleared = r.boundaries.filter((b) => b.result === 'cleared').length;
    body.append(h('tr', null, h('td', null, when(r.started_at)), h('td', { class: 'text note' }, whyNotCounted(r)),
      h('td', null, String(cleared)), h('td', null, r.plugin_version || '—')));
  }
}

function renderRun(v, r) {
  const died = r.result === 'death';
  const delves = v.tables.run_delves.filter((d) => d.run_id === r.run_id);
  $('run-title').textContent = 'Run of ' + when(r.started_at);

  const tiles = clear($('run-tiles'));
  tiles.append(tile('Outcome', r.outcome, r.unique ? 'Unique: ' + r.unique.split(', ').map((k) => SHORT[k] || k).join(', ') : null, 'small' + (died ? ' neg' : '')));
  tiles.append(tile('Run time', mmss(r.total_seconds), 'Fighting ' + mmss(r.fight_seconds) + ' · downtime ' + mmss(r.idle_seconds)));
  tiles.append(died
    ? tile('Chest', gp(r.loot_lost), 'Lost on death', 'lost')
    : tile('Chest', gp(r.loot), 'Claimed'));
  tiles.append(tile('Supplies used', gp(r.supplies), r.price_missing ? 'Some items had no price and count as 0' : null, 'neg'));
  tiles.append(tile('Net', signedGp(r.net), r.death_fee ? 'After a ' + gp(r.death_fee) + ' gravestone fee' : null, r.net < 0 ? 'neg' : 'pos'));
  tiles.append(tile('Damage taken', int(r.damage_taken)));
  tiles.append(tile('Prayer used', int(r.prayer_used)));
  if (r.full_run_seconds !== null) {
    tiles.append(tile('Delves 1 to 8', mmss(r.full_run_seconds),
      r.full_run_new_pb ? '★ New personal best' + (r.full_run_pb !== null ? ', was ' + mmss(r.full_run_pb) : '')
        : r.full_run_pb !== null ? 'Personal best ' + mmss(r.full_run_pb) : null));
  }
  if (r.deep_delves !== null) tiles.append(tile('Deep delves completed', int(r.deep_delves), 'Lifetime, as the game reported'));

  const cats = delves.map((d) => String(d.delve));
  legend($('run-time-legend'), [[COLORS.gold, 'Fighting'], [COLORS.grey, 'Downtime before the next delve'], [COLORS.yellow, 'Personal best']]);
  columnChart($('run-time-chart'), {
    ariaLabel: 'Time per delve for the run of ' + when(r.started_at) + ': ' + mmss(r.fight_seconds) + ' fighting and ' + mmss(r.idle_seconds) + ' downtime over ' + plural(delves.length, 'delve'),
    what: 'Delve', categories: cats, yFormat: mmss, xLabel: 'Delve', left: 44,
    stacks: [
      { label: 'fighting', color: COLORS.gold, values: delves.map((d) => d.seconds) },
      { label: 'downtime', color: COLORS.grey, values: delves.map((d) => d.idle_seconds) },
    ],
    ticks: { label: 'personal best', color: COLORS.yellow, values: delves.map((d) => (d.new_pb ? d.seconds : d.pb_seconds)) },
  });
  legend($('run-value-legend'), [[COLORS.green, 'Loot'], [COLORS.grey, 'Loot lost on death'], [COLORS.red, 'Supplies used'], [COLORS.cyan, 'Running net']]);
  columnChart($('run-value-chart'), {
    ariaLabel: 'Value per delve for the run of ' + when(r.started_at) + ', ending at a net of ' + signedGp(r.net),
    what: 'Delve', categories: cats, yFormat: gp, xLabel: 'Delve', left: 58,
    stacks: [
      { label: 'loot', color: COLORS.green, values: delves.map((d) => d.loot) },
      { label: 'loot lost on death', color: COLORS.grey, values: delves.map((d) => d.loot_lost) },
    ],
    down: { label: 'supplies used', color: COLORS.red, values: delves.map((d) => d.supplies) },
    line: { label: 'running net', color: COLORS.cyan, values: delves.map((d) => d.cum_net) },
  });

  const body = clear($('run-delves').tBodies[0]);
  for (const d of delves) {
    const diedHere = d.result === 'died';
    let vs = '';
    let vsCls = null;
    if (d.new_pb) {
      vs = '★ New PB' + (d.vs_pb !== null ? ' (' + (d.vs_pb > 0 ? '+' : '') + d.vs_pb + 's)' : '');
      vsCls = 'star';
    } else if (d.vs_pb !== null) {
      vs = d.vs_pb > 0 ? '+' + d.vs_pb + 's' : d.vs_pb + 's';
      vsCls = d.vs_pb <= 0 ? 'pos' : null;
    }
    let loot;
    if (d.chest_skipped) {
      loot = h('td', { class: 'note' }, 'Counted in the next delve');
    } else if (d.loot_lost) {
      loot = h('td', { class: 'lost' }, gp(d.loot_lost));
    } else if (d.loot_from_delve !== null && d.loot_from_delve < d.delve) {
      loot = h('td', null, gp(d.loot) + ' (delves ' + d.loot_from_delve + ' to ' + d.delve + ')');
    } else {
      loot = h('td', null, diedHere ? '—' : gp(d.loot));
    }
    body.append(h('tr', null,
      h('td', { class: diedHere ? 'died' : null }, d.delve + (diedHere ? ' (died)' : d.result === 'left' ? ' (left)' : '')),
      h('td', null, mmss(d.seconds)),
      h('td', null, d.pb_seconds !== null ? mmss(d.pb_seconds) : '—'),
      h('td', { class: vsCls }, vs),
      h('td', null, mmss(d.idle_seconds)),
      h('td', null, int(d.damage)),
      h('td', null, int(d.prayer)),
      h('td', null, gp(d.supplies)),
      loot,
      h('td', { class: d.net < 0 ? 'neg' : 'pos' }, signedGp(d.net)),
      h('td', { class: d.cum_net < 0 ? 'neg' : 'pos' }, signedGp(d.cum_net))));
  }

  const sup = clear($('run-supplies').tBodies[0]);
  const used = v.tables.run_supplies.filter((x) => x.run_id === r.run_id);
  for (const x of used) {
    const [name, qty] = potion(x.item, x.qty);
    sup.append(h('tr', null, h('td', null, name), h('td', { class: 'text' }, x.category), h('td', null, qty), h('td', null, gp(x.gp))));
  }
  if (!used.length) sup.append(h('tr', null, h('td', { colspan: 4, class: 'note' }, 'Nothing was used.')));

  $('run-chest-title').textContent = died ? 'In the chest (lost on death)' : 'In the chest';
  const chest = clear($('run-chest').tBodies[0]);
  const items = v.tables.run_chest.filter((x) => x.run_id === r.run_id);
  for (const x of items) {
    const cls = x.lost ? 'lost' : null;
    chest.append(h('tr', null, h('td', { class: cls }, x.item), h('td', { class: cls }, int(x.qty)),
      h('td', { class: cls }, x.untradeable ? 'untradeable' : x.price_missing ? 'price missing' : gp(x.gp))));
  }
  if (!items.length) chest.append(h('tr', null, h('td', { colspan: 3, class: 'note' }, 'The chest was never opened, so its contents were not recorded.')));
}

function renderBoard(v) {
  const body = clear($('board').tBodies[0]);
  for (const r of v.odds.board) {
    const fill = h('i');
    fill.style.width = (r.chance * 100) + '%';
    fill.style.background = r.status === 'Got it' ? COLORS.green : COLORS.gold;
    const chipCls = 'chip' + (r.status === 'Got it' ? ' ok' : r.status === 'Next target' ? ' next' : '');
    body.append(h('tr', null,
      h('td', null, r.target),
      h('td', null, r.copy || ''),
      h('td', null, r.expected === null ? '' : r.expected.toFixed(2)),
      h('td', null, h('div', { class: 'barcell' }, h('span', { class: 'bar' }, fill), h('span', null, pct(r.chance)))),
      h('td', null, h('span', { class: chipCls }, r.status + (r.status === 'Got it' && r.owned > 1 && r.expected !== null ? ' ×' + r.owned : '')))));
  }
}

function renderForward(v) {
  const s = v.odds.summary[0];
  const depth = state.depth;
  const rows = v.odds.forward.filter((r) => r.depth === depth);
  const o = s.owned_uniques;
  const keys = state.mode === 'cum'
    ? [['cum1', (o + 1) + '+ uniques'], ['cum2', (o + 2) + '+ uniques'], ['cum_treads', 'Treads'], ['cum_eye', 'Eye of Ayak'], ['cum_pet', 'Pet']]
    : [['plus1', '+1 unique'], ['plus2', '+2 uniques'], ['treads', 'Treads'], ['eye', 'Eye of Ayak'], ['pet', 'Pet']];
  const per = v.odds.perrun.find((r) => r.depth === depth);
  $('forward-note').textContent = (state.mode === 'cum'
    ? 'The share of players with your clears who would have each drop after that many more runs, counting everything you have cleared so far. A drop you own counts toward its next copy.'
    : 'The chance of each drop within that many runs, counting future runs only.')
    + ' Per delve ' + depth + ' run: any unique 1/' + per.any + ' · eye 1/' + per.eye + ' · treads 1/' + per.treads + ' · pet 1/' + per.pet + '.';
  legend($('forward-legend'), keys.map((k, i) => [SERIES[i], k[1]]));
  lineChart($('forward-chart'), {
    ariaLabel: (state.mode === 'cum' ? 'Chance you would have each drop by then, ' : 'Chance of each new drop, ')
      + 'over the next 0 to 100 delve ' + depth + ' runs. After 100 runs: '
      + keys.map((k) => k[1] + ' ' + pct(rows[rows.length - 1][k[0]])).join(', '),
    height: 280, xDomain: [0, 100], yDomain: [0, 1],
    xFormat: (x) => '+' + x, yFormat: (y) => Math.round(y * 100) + '%', xLabel: 'More delve ' + depth + ' runs',
    series: keys.map((k, i) => ({ label: k[1], color: SERIES[i], points: rows.map((r) => [r.runs, r[k[0]]]) })),
  });
}

function wholeTicks(n) {
  const step = Math.max(1, Math.ceil(n / 8));
  const out = [];
  for (let i = 0; i <= n; i += step) out.push(i);
  return out;
}

function renderHistory(v) {
  const snaps = v.odds.snapshots;
  const n = Math.max(1, snaps.length - 1);
  const label = state.baseline ? 'Plugin runs since your scoreboard' : 'Plugin runs';
  const pb = snaps.filter((x) => x.pb17 !== null);
  if (!pb.length) {
    emptyChart($('pb-chart'), 'Shows once there is a best time for each of delves 1 to 7.');
  } else {
    const lo = Math.min(...pb.map((x) => x.pb17));
    const hi = Math.max(...pb.map((x) => x.pb17));
    lineChart($('pb-chart'), {
      ariaLabel: 'Personal bests for delves 1 to 7 added up, from ' + mmss(pb[0].pb17) + ' to ' + mmss(pb[pb.length - 1].pb17),
      xDomain: [0, n], yDomain: [Math.max(0, lo - 20), hi + 20], xTicks: wholeTicks(n),
      xFormat: (x) => String(x), yFormat: (y) => mmss(Math.round(y)), xLabel: label,
      series: [{ label: 'PB total, delves 1 to 7', color: COLORS.gold, points: pb.map((x) => [x.i, x.pb17]), dots: pb.length < 40 }],
    });
  }
  legend($('clears-legend'), [[COLORS.gold, 'Delve 7'], [COLORS.yellow, 'Delve 8']]);
  const last = snaps[snaps.length - 1];
  lineChart($('clears-chart'), {
    ariaLabel: 'Lifetime clears: delve 7 from ' + snaps[0].d7 + ' to ' + last.d7 + ', delve 8 from ' + snaps[0].d8 + ' to ' + last.d8,
    xDomain: [0, n], yDomain: [Math.max(0, Math.min(snaps[0].d7, snaps[0].d8) - 1), Math.max(last.d7, last.d8) + 1], xTicks: wholeTicks(n),
    xFormat: (x) => String(x), yFormat: (y) => String(Math.round(y)), xLabel: label,
    series: [
      { label: 'Delve 7 clears', color: COLORS.gold, points: snaps.map((x) => [x.i, x.d7]) },
      { label: 'Delve 8 clears', color: COLORS.yellow, points: snaps.map((x) => [x.i, x.d8]) },
    ],
  });
}

function renderTables(v) {
  const pbs = clear($('pbs').tBodies[0]);
  for (const r of v.odds.pbs) {
    const d = r.since_baseline;
    pbs.append(h('tr', null, h('td', null, r.label), h('td', null, r.pb),
      h('td', { class: d !== null && d < 0 ? 'pos' : null }, d === null ? '' : d < 0 ? d + 's' : d === 0 ? '0s' : '+' + d + 's')));
  }
  if (!v.odds.pbs.length) pbs.append(h('tr', null, h('td', { colspan: 3, class: 'note' }, 'No best times yet.')));
  $('pbs-note').textContent = "The fastest of your scoreboard, your logged fights and the best the game itself reported.";

  const f = (x) => (x === null ? '–' : x.toFixed(3));
  const per = clear($('perdelve').tBodies[0]);
  for (const r of v.odds.perdelve) {
    per.append(h('tr', null, h('td', null, r.label), h('td', null, int(r.clears)), h('td', null, f(r.cloth)),
      h('td', null, f(r.eye)), h('td', null, f(r.treads)), h('td', null, f(r.pet)), h('td', null, r.all.toFixed(2))));
  }
}

function render() {
  const v = state.view;
  renderHeader(v);
  renderBaselineNote(v);
  $('dashboard').hidden = !v.odds;
  if (!v.odds) return;
  segs();
  renderTiles(v);
  renderDrops(v);
  renderDry(v);
  renderRuns(v);
  renderBoard(v);
  renderForward(v);
  renderHistory(v);
  renderTables(v);
}

// ---------------------------------------------------------------- wiring
function wire() {
  $('btn-paste').addEventListener('click', async () => {
    try {
      takeTexts([await navigator.clipboard.readText()]);
    } catch (e) {
      $('paste-box').open = true;
      $('paste-area').focus();
      say('This browser did not let the page read the clipboard. Paste into the box below instead.', true);
    }
  });
  $('btn-load-text').addEventListener('click', () => {
    takeTexts([$('paste-area').value]);
    $('paste-area').value = '';
  });
  document.addEventListener('paste', (e) => {
    const t = e.target;
    if (t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    if (text) {
      e.preventDefault();
      takeTexts([text]);
    }
  });

  $('btn-files').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', (e) => {
    takeFiles(e.target.files);
    e.target.value = '';
  });
  if (typeof window.showDirectoryPicker === 'function') {
    $('btn-folder').hidden = false;
    $('btn-folder').addEventListener('click', takeFolder);
  }
  let depth = 0;
  document.addEventListener('dragenter', (e) => {
    e.preventDefault();
    depth += 1;
    document.body.classList.add('dragging');
  });
  document.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) document.body.classList.remove('dragging');
  });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    document.body.classList.remove('dragging');
    if (e.dataTransfer && e.dataTransfer.files.length) takeFiles(e.dataTransfer.files);
  });

  $('btn-sample').addEventListener('click', async () => {
    try {
      const res = await fetch(BOSS.sample);
      if (!res.ok) throw new Error('missing');
      takeTexts([await res.text()], { sample: true });
    } catch (e) {
      say('The sample data could not be loaded.', true);
    }
  });

  $('remember').addEventListener('change', () => {
    if (remembering()) {
      save();
      if (!$('status').textContent || !$('status').classList.contains('bad')) say('Your runs and scoreboard will be remembered on this device.');
    } else {
      forgetStored();
      say('Nothing is stored on this device now.');
    }
  });
  $('btn-forget').addEventListener('click', () => {
    forgetStored();
    state.records = [];
    state.baseline = null;
    state.sample = false;
    state.runId = null;
    $('remember').checked = false;
    $('baseline-form').reset();
    setFormTime(new Date());
    say('Everything was forgotten: nothing is loaded and nothing is stored.');
    refresh();
  });

  $('baseline-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const out = readBaselineForm();
    const status = $('baseline-status');
    if (out.error || !out.baseline) {
      status.textContent = out.error || 'That scoreboard could not be read.';
      status.className = 'status bad';
      return;
    }
    if (state.sample) {
      state.records = [];
      state.sample = false;
    }
    state.baseline = out.baseline;
    status.textContent = 'Scoreboard added.';
    status.className = 'status';
    save();
    refresh();
  });
  $('btn-baseline-clear').addEventListener('click', () => {
    state.baseline = null;
    $('baseline-form').reset();
    setFormTime(new Date());
    $('baseline-status').textContent = 'Scoreboard removed.';
    $('baseline-status').className = 'status';
    save();
    refresh();
  });

  let timer = null;
  let width = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === width) return;
    width = window.innerWidth;
    clearTimeout(timer);
    timer = setTimeout(render, 150);
  });
}

async function start() {
  try {
    const res = await fetch(BOSS.data);
    if (!res.ok) throw new Error('missing');
    state.ref = await res.json();
  } catch (e) {
    say('The page could not load its own reference data. Try reloading.', true);
    return;
  }
  $('version-line').textContent = 'Drop rates as of ' + state.ref.version + '.';
  buildBaselineForm();
  restore();
  fillBaselineForm();
  wire();
  refresh();
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('sw.js').catch(() => {
      // Offline use is a convenience; the page works without it.
    });
  }
}

start();
