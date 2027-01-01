import hashlib
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).parent.parent
DIRECT = """
heatgrid.analysis.balance heatgrid.billing.consumption heatgrid.meters.backfill heatgrid.storage
""".split()
INDIRECT = """
heatgrid.analysis.leaks heatgrid.billing.invoices heatgrid.cli heatgrid.jobs.leak_scan
heatgrid.jobs.monthly_invoices heatgrid.jobs.nightly_compact heatgrid.jobs.nightly_ingest heatgrid.jobs.runner
heatgrid.meters heatgrid.meters.ingest
""".split()
SCRIPTS = ["heatgrid", "heatgrid-backfill"]
JOBS = ["compact", "ingest", "invoices", "leaks"]
USED = ["append", "close", "compact", "last", "meters", "read"]
UNUSED = ["export_csv", "first"]


class Analysis(unittest.TestCase):
    def setUp(self):
        self.impact = json.loads((ROOT / "analysis" / "impact.json").read_text(encoding="utf-8"))


class Direct(Analysis):
    def test_component(self):
        self.assertEqual(self.impact["component"], "heatgrid.storage.timeseries")

    def test_direct(self):
        self.assertEqual(sorted(self.impact["direct"]), sorted(DIRECT))


class Indirect(Analysis):
    def test_indirect(self):
        self.assertEqual(sorted(self.impact["indirect"]), sorted(INDIRECT))


class EntryPoints(Analysis):
    def test_scripts(self):
        self.assertEqual(sorted(self.impact["scripts"]), SCRIPTS)

    def test_jobs(self):
        self.assertEqual(sorted(self.impact["jobs"]), JOBS)


class Methods(Analysis):
    def test_used(self):
        self.assertEqual(sorted(self.impact["methods"]["used"]), USED)

    def test_unused(self):
        self.assertEqual(sorted(self.impact["methods"]["unused"]), UNUSED)


class Report(unittest.TestCase):
    def section(self, heading):
        lines = (ROOT / "analysis" / "report.md").read_text(encoding="utf-8").splitlines()
        starts = [i for i, line in enumerate(lines) if line.strip().lower() == f"## {heading}".lower()]
        self.assertTrue(starts, f'no heading "## {heading}"')
        rest = lines[starts[0] + 1 :]
        end = next((i for i, line in enumerate(rest) if re.match(r"##? ", line)), len(rest))
        return "\n".join(rest[:end])

    def names(self, heading, words):
        text = self.section(heading)
        # Whole names: "heatgrid.meters" is not named by "heatgrid.meters.ingest".
        missing = [w for w in words if not re.search(rf"(?<![\w.-]){re.escape(w)}(?![\w-]|\.\w)", text)]
        self.assertEqual(missing, [])

    def test_modules(self):
        self.names("Affected modules", DIRECT + INDIRECT)

    def test_scripts_and_jobs(self):
        self.names("Scripts and jobs", SCRIPTS + JOBS)

    def test_methods(self):
        text = self.section("What the new client must offer")
        self.assertEqual([m for m in USED if not re.search(rf"\b{m}\b", text)], [])


class Source(unittest.TestCase):
    def test_unchanged(self):
        digest = hashlib.sha256()
        files = [p for d in ("heatgrid", "config") for p in (ROOT / d).rglob("*") if p.suffix in (".py", ".json")]
        for name in sorted(p.relative_to(ROOT).as_posix() for p in files):
            digest.update(name.encode() + b"\n" + (ROOT / name).read_bytes())
        self.assertEqual(digest.hexdigest(), "cd977d2e7522897367cc7249bebabbe3f989b2d73ad19c1b5dd2d23882fb4d93")
