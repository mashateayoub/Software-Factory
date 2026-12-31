import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from heatgrid.cli import main
from heatgrid.meters.decode import checksum
from heatgrid.storage import EventLog, SeriesStore

METERS = [
    {"id": "B1", "branch": "north", "house": "-", "is_branch_meter": True},
    {"id": "4711", "branch": "north", "house": "Mill Lane 1"},
    {"id": "4712", "branch": "north", "house": "Mill Lane 2"},
]
JOBS = str(Path(__file__).parent.parent / "config" / "jobs.json")


class Jobs(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = Path(folder.name)
        for name in ("inbox", "outbox"):
            (self.dir / name).mkdir()
        (self.dir / "catalog.json").write_text(json.dumps(METERS))
        names = ("readings", "events", "inbox", "outbox", "catalog.json", "open.json")
        paths = {n.removesuffix(".json"): str(self.dir / n) for n in names}
        self.settings = {"today": "2026-02-05", "open_invoices": paths.pop("open"), **paths}

    def run_job(self, name):
        (self.dir / "settings.json").write_text(json.dumps(self.settings))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            main(["run", name, "--settings", str(self.dir / "settings.json"), "--jobs", JOBS])
        return json.loads(out.getvalue())

    def fill(self, start, end, values):
        with SeriesStore(self.settings["readings"]) as store:
            for meter, kwh in values.items():
                store.append(meter, start, 1000.0)
                store.append(meter, end, 1000.0 + kwh)

    def test_ingest_counts_bad_lines(self):
        body = "HM;4711;2026-01-31T23:45;0018233.4;OK"
        (self.dir / "inbox" / "a.txt").write_text(f"{body}*{checksum(body)}\n{body}*00\n")
        self.assertEqual(self.run_job("ingest"), {"good": 1, "bad": 1})
        self.assertEqual(len(EventLog(self.settings["events"]).read("bad-telegram")), 1)

    def test_invoices_of_last_month(self):
        self.fill("2026-01-01T00:00", "2026-01-31T23:45", {"4711": 900.0})
        self.assertEqual(self.run_job("invoices"), {"written": 1, "silent": ["4712"]})
        self.assertIn("121.10 EUR", (self.dir / "outbox" / "2026-01-4711.txt").read_text())

    def test_leaks(self):
        self.fill("2026-01-30T00:00", "2026-02-04T00:00", {"B1": 1000.0, "4711": 400.0, "4712": 350.0})
        self.assertEqual(self.run_job("leaks"), {"branches": ["north"]})

    def test_compact_keeps_one_reading_a_day(self):
        self.fill("2024-05-01T06:00", "2024-05-01T18:00", {"4711": 5.0})
        self.assertEqual(self.run_job("compact"), {"removed": 1})

    def test_reminders(self):
        Path(self.settings["open_invoices"]).write_text(
            json.dumps([{"number": "2025-12-4711", "sent": "2026-01-02", "cents": 9050}])
        )
        self.assertEqual(self.run_job("reminders"), {"sent": 1})


if __name__ == "__main__":
    unittest.main()
