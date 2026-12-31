import os
import subprocess
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def run(*args, **env):
    clean = {k: v for k, v in os.environ.items() if not k.startswith("REORDER_")}
    r = subprocess.run([sys.executable, "-m", "reorder", *args], cwd=ROOT, env={**clean, **env}, capture_output=True, text=True)
    return r.stdout, r.stderr, r.returncode


class ProgramTest(unittest.TestCase):
    stock = "samples/stock.csv"

    def test_days(self):
        def days(*args, **env):
            return run("suggest", self.stock, "--today", "2026-03-02", *args, **env)[0]

        self.assertEqual(days(), days("--days", "21"))
        self.assertNotEqual(days(), days("--days", "14"))
        self.assertEqual(days("--days", "21", REORDER_DAYS="90"), days())
        self.assertEqual(days(REORDER_DAYS="90"), days("--days", "90"))
        self.assertEqual(days(REORDER_DAYS=""), days("--min-packs", "1"))

    def test_expired(self):
        def rows(*args, **env):
            return run("expired", self.stock, "--today", "2026-03-01", *args, **env)

        self.assertEqual(rows(), rows("--within", "7", "--format", "text"))
        self.assertNotEqual(rows()[0], rows("--within", "6")[0])
        self.assertEqual(rows("--fail")[2], 0)
        self.assertEqual(rows("--fail", "--today", "2026-03-02")[2], 1)

    def test_exit_codes(self):
        self.assertEqual(run("suggest", self.stock, "--days", "x")[2], 2)
        self.assertEqual(run("suggest", "samples/none.csv")[2], 3)
        self.assertEqual(run("expired", "samples/broken.csv")[2], 4)
