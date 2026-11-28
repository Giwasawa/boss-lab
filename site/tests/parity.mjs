// Run the JavaScript engine on the test cases and print what it produced.
//
//   node site/tests/parity.mjs > actual.json
//
// tools/site_reference.py writes the same from the Python engine, which is the
// reference, and engine/tests/test_site_parity.py compares the two. Records go
// through core/load.js first, exactly as they do on the page, so the check also
// proves the loader leaves a well-formed record meaning what it meant.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseText, mergeRecords } from '../js/core/load.js';
import { buildHistory } from '../js/core/history.js';
import { Scoreboard } from '../js/core/scoreboard.js';
import { importRuns } from '../js/bosses/doom-of-mokhaiotl/import.js';
import { DoomTables } from '../js/bosses/doom-of-mokhaiotl/tables.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BOSS = 'doom-of-mokhaiotl';
const ref = JSON.parse(readFileSync(join(REPO, 'site', 'data', BOSS + '.json'), 'utf8'));
const cases = JSON.parse(readFileSync(join(REPO, 'site', 'tests', 'cases.json'), 'utf8'));
const uniqueKeys = ref.uniques.map((u) => u.key);

const out = cases.map((c) => {
  const records = [];
  for (const f of c.files) {
    const parsed = parseText(readFileSync(join(REPO, f), 'utf8'), BOSS, uniqueKeys);
    const refused = Object.keys(parsed.refused);
    if (refused.length) throw new Error(f + ': the loader refused lines: ' + refused.join(', '));
    mergeRecords(records, parsed.records);
  }
  const tables = importRuns(records, ref.items, ref.unique_ids);
  const history = buildHistory(c.baseline, tables, records);
  const sb = new Scoreboard(history.snapshots, history.uniques, ref.cap);
  return { name: c.name, import: tables, history, odds: new DoomTables(ref).tables(sb) };
});
process.stdout.write(JSON.stringify(out));
