import contextlib
import io
import os
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORIGINAL = ROOT / "tests" / "hidden_legacy_bill.txt"
sys.path.insert(0, str(ROOT))

NAMES = ["Lotte", "lotte", " Lotte ", "Seeschwalbe", "Old Tom", "A very long boat name indeed", "Möwe", "Ebb"]


def random_line(rng):
    kind = rng.random()
    if kind < 0.05:
        return "# " + rng.choice(NAMES)
    if kind < 0.08:
        return rng.choice(["", "   "])
    if kind < 0.14:
        return rng.choice(["Lotte;2026-07-01;90", "nonsense", "Lotte;2026-07-01;9.5;2", "Lotte;2026-07-01;90;two;E"])
    day = rng.choice(["2026-07-01", "2026-07-31", "2026-07-15", "2026-06-30", "2026-08-01", "2025-07-09"])
    length = rng.choice([rng.randint(1, 250), 90, 91, 99, 100, 0, -5])
    nights = rng.choice([rng.randint(1, 30), 6, 7, 8, 14, 0, -1])
    fields = [rng.choice(NAMES), day, str(length), str(nights)]
    if rng.random() < 0.6:
        fields.append(rng.choice(["", "E", "M", "EM", "ME", "e", "m", "X E"]))
    if rng.random() < 0.05:
        fields.append("left early")
    return ";".join(fields)


def random_file(seed):
    rng = random.Random(seed)
    lines = [random_line(rng) for _ in range(rng.choice([0, 1, 3, 12, 40]))]
    return "".join(line + "\n" for line in lines)


def run(script, folder, *args):
    r = subprocess.run([sys.executable, str(script), *args], cwd=folder, capture_output=True, timeout=30)
    ledger = Path(folder, "ledger.csv")
    return (r.returncode, r.stdout, r.stderr), ledger.read_bytes() if ledger.exists() else None


class Case(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def both(self, *args, ledger=None):
        results = []
        for name, script in [("old", ORIGINAL), ("new", ROOT / "bill.py")]:
            cwd = self.folder / name
            cwd.mkdir(exist_ok=True)
            if ledger is not None:
                (cwd / "ledger.csv").write_text(ledger)
            results.append(run(script, cwd, *args))
        return results

    def visits(self, text):
        path = self.folder / "visits.txt"
        path.write_text(text, encoding="utf-8")
        return str(path)


class Printed(Case):
    def test_random_files(self):
        for seed in range(60):
            old, new = self.both(self.visits(random_file(seed)), "2026-07")
            self.assertEqual(new[0], old[0], f"seed {seed}")

    def test_wrong_calls(self):
        file = self.visits("Lotte;2026-07-01;90;2\n")
        for args in [(), (file,), (file, "2026-7"), (file, "2026-13"), (file, "July 26"), ("missing.txt", "2026-07"), (file, "2026-07", "x")]:
            old, new = self.both(*args)
            self.assertEqual(new[0], old[0], args)


class Ledger(Case):
    def test_first_run_and_later_runs(self):
        file = self.visits("".join(random_file(seed) for seed in (3, 4, 5)))
        for month in ["2026-07", "2026-06", "2030-01", "2026-08"]:
            old, new = self.both(file, month)
            self.assertEqual(new[1], old[1], month)

    def test_an_existing_ledger(self):
        old, new = self.both(self.visits("Lotte;2026-07-01;90;9;M\n"), "2026-07", ledger="month,boats,nights,net,vat\n")
        self.assertEqual(new[1], old[1])


class Values(Case):
    LINES = [
        "# July",
        "Lotte;2026-07-01;71;8",
        "seeschwalbe;2026-07-02;94;3;EM",
        "broken line",
        " LOTTE ;2026-07-20;71;1;E",
        "Old Tom;2026-06-30;120;2",
        "Ebb;2026-07-03;0;2",
    ]

    def bill(self, lines, month="2026-07"):
        from harbour.fees import bill_month

        return bill_month(lines, month)

    def test_boats_totals_and_skipped_lines(self):
        bill = self.bill(self.LINES)
        self.assertEqual(
            [(b.name, b.nights, b.cents) for b in bill.boats],
            [("Lotte", 9, 8 * 180 * 7 + 8 * 180 + 350), ("seeschwalbe", 3, int((10 * 180 * 3 + 1050) * 0.85))],
        )
        self.assertEqual(bill.nights, 12)
        self.assertEqual(bill.net_cents, sum(b.cents for b in bill.boats))
        self.assertEqual(bill.vat_cents, int(bill.net_cents * 0.07 + 0.5))
        self.assertEqual(list(bill.skipped), [4, 7])

    def test_any_iterable_and_a_month_without_visits(self):
        bill = self.bill(iter(line + "\n" for line in self.LINES), "2031-01")
        self.assertEqual((list(bill.boats), bill.nights, bill.net_cents, bill.vat_cents), ([], 0, 0, 0))
        self.assertEqual(list(bill.skipped), [4])

    def test_a_month_that_is_none(self):
        for month in ["2026-7", "2026-13", "July", ""]:
            with self.assertRaises(ValueError):
                self.bill(self.LINES, month)


class Pure(Case):
    def test_no_printing_no_files_and_the_same_answer_again(self):
        before = os.getcwd()
        os.chdir(self.folder)
        self.addCleanup(os.chdir, before)
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            from harbour.fees import bill_month

            lines = ["Lotte;2026-07-01;71;8", "oops"]
            first = bill_month(lines, "2026-07")
            bill_month(["Ebb;2026-07-01;80;1"], "2026-07")
            again = bill_month(lines, "2026-07")
        self.assertEqual((out.getvalue(), err.getvalue()), ("", ""))
        self.assertEqual(os.listdir(self.folder), [])
        self.assertEqual(
            [(b.name, b.nights, b.cents) for b in again.boats], [(b.name, b.nights, b.cents) for b in first.boats]
        )
        self.assertEqual((again.net_cents, list(again.skipped)), (first.net_cents, [2]))


if __name__ == "__main__":
    unittest.main()
