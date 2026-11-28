"""The JavaScript engine the public dashboard runs must agree with the Python one.

The Python engine is the reference. tools/site_reference.py runs it on every case in
site/tests/cases.json, site/tests/parity.mjs runs the JavaScript port on the same
cases, and this compares every value of every table: numbers to within 1e-4, as
engine/tests/test_acceptance.py does for the legacy pipeline, and everything else
exactly.

The cases cover plugin 0.2.1, 0.3.0 and 0.3.1 records, a skipped chest, a new
personal best, a death, a baseline scoreboard, and a month of invented runs.
"""
import json
import os
import shutil
import subprocess
import sys
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TOLERANCE = 1e-4


def differences(a, b, path, out):
    if isinstance(a, bool) or isinstance(b, bool) or a is None or b is None:
        if a != b or type(a) is not type(b):
            out.append("%s: %r != %r" % (path, a, b))
    elif isinstance(a, (int, float)) and isinstance(b, (int, float)):
        if abs(a - b) > TOLERANCE:
            out.append("%s: %r != %r" % (path, a, b))
    elif isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(set(a) | set(b)):
            if k not in a or k not in b:
                out.append("%s.%s: only in %s" % (path, k, "python" if k in a else "javascript"))
            else:
                differences(a[k], b[k], "%s.%s" % (path, k), out)
    elif isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            out.append("%s: %d rows != %d rows" % (path, len(a), len(b)))
        for i, (x, y) in enumerate(zip(a, b)):
            differences(x, y, "%s[%d]" % (path, i), out)
    elif a != b:
        out.append("%s: %r != %r" % (path, a, b))


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class TestSiteParity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        py = subprocess.run([sys.executable, os.path.join(REPO, "tools", "site_reference.py")],
                            check=True, capture_output=True, cwd=REPO)
        js = subprocess.run(["node", os.path.join(REPO, "site", "tests", "parity.mjs")],
                            check=True, capture_output=True, cwd=REPO)
        cls.python = json.loads(py.stdout)
        cls.javascript = json.loads(js.stdout)

    def test_same_cases(self):
        self.assertEqual([c["name"] for c in self.python], [c["name"] for c in self.javascript])
        self.assertGreaterEqual(len(self.python), 5)

    def test_every_value_matches(self):
        out = []
        for p, j in zip(self.python, self.javascript):
            for part in ("import", "history", "odds"):
                differences(p[part], j[part], "%s / %s" % (p["name"], part), out)
        self.assertEqual([], out, "%d value(s) differ:\n  %s" % (len(out), "\n  ".join(out[:40])))

    def test_the_cases_exercise_the_rules(self):
        """A parity test over empty tables proves nothing, so check the fixtures bite."""
        rows = [d for c in self.python for d in c["import"]["run_delves"]]
        summaries = [s for c in self.python for s in c["import"]["run_summary"]]
        self.assertTrue(any(d["chest_skipped"] for d in rows), "no skipped chest")
        self.assertTrue(any(d["new_pb"] for d in rows), "no new personal best")
        self.assertTrue(any(d["new_pb"] and d["pb_seconds"] is not None for d in rows),
                        "no new personal best measured against the one it beat")
        self.assertTrue(any(s["result"] == "death" and s["death_fee"] for s in summaries))
        self.assertTrue(any(s["full_run_new_pb"] for s in summaries))
        self.assertTrue(any(s["unique"] for s in summaries))
        self.assertTrue(any(c["import"]["totals"][0]["skipped"] for c in self.python))
        late = next(c for c in self.python if c["name"].startswith("a scoreboard read after every run"))
        owned = sorted(u["item"] for u in late["history"]["uniques"])
        self.assertEqual(["cloth", "pet"], owned,
                         "a drop logged before the baseline counts once; a typed one is not doubled")
        versions = {s["plugin_version"] for s in summaries}
        self.assertTrue({"0.2.1", "0.3.0", "0.3.1"} <= versions, versions)


class TestSiteData(unittest.TestCase):
    def test_generated_reference_data_is_in_step_with_the_spec(self):
        r = subprocess.run([sys.executable, os.path.join(REPO, "tools", "build_site_data.py"),
                            "--check"], capture_output=True, cwd=REPO)
        self.assertEqual(0, r.returncode, r.stdout.decode())


if __name__ == "__main__":
    unittest.main(verbosity=2)
