import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGINAL = "import sys; from tests.hidden_original_cli import main; sys.exit(main(sys.argv[1:]))"


class InFolder(unittest.TestCase):
    maxDiff = None

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name

    def path(self, name):
        return os.path.join(self.folder, name)

    def write(self, name, text):
        with open(self.path(name), "w", encoding="utf-8") as f:
            f.write(text)
        return self.path(name)

    def read(self, name):
        if not os.path.exists(self.path(name)):
            return None
        with open(self.path(name), encoding="utf-8") as f:
            return f.read()

    def run_it(self, how, *args, cwd=ROOT):
        env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "COLUMNS": "80"}
        r = subprocess.run([sys.executable, *how, *args], capture_output=True, text=True, cwd=cwd, env=env)
        return r.stdout, r.stderr, r.returncode


class UsesTheFunctions(InFolder):
    def project(self, replacement):
        """A copy of the project in which some functions of coldstore/report.py are replaced."""
        project = self.path("project")
        shutil.copytree(os.path.join(ROOT, "coldstore"), os.path.join(project, "coldstore"), ignore=shutil.ignore_patterns("__pycache__"))
        report = os.path.join(project, "coldstore", "report.py")
        self.assertTrue(os.path.exists(report), "coldstore/report.py is missing")
        os.rename(report, os.path.join(project, "coldstore", "report_before.py"))
        with open(report, "w", encoding="utf-8") as f:
            f.write(
                "import coldstore.report_before as before\n"
                "globals().update({k: v for k, v in vars(before).items() if not k.startswith('__')})\n" + replacement
            )
        return project

    def test_output_alarms_and_exit_code(self):
        project = self.project(
            "def build_report(*args, **kwargs):\n"
            "    return {'lines': ['first', 'second'], 'alarms': ['from', 'report'], 'exit_code': 1}\n"
        )
        readings = self.write("r.csv", "2026-04-11T11:50;a;1\n")
        limits = self.write("l.json", '{"a": {"max": 5}}')
        got = self.run_it(
            ["-m", "coldstore"], readings, "--limits", limits, "--state", self.path("s.json"), "--now", "2026-04-11T12:00", cwd=project
        )
        self.assertEqual(got, ("first\nsecond\n", "", 1))
        self.assertEqual(json.loads(self.read("s.json")), ["from", "report"])

    def test_readings_and_ignored_lines(self):
        project = self.project(
            "from datetime import datetime\n"
            "def parse_readings(lines):\n"
            "    return [(datetime(2026, 4, 11, 11, 50), 'b', 3.0)], [7, 40]\n"
        )
        readings = self.write("r.csv", "2026-04-11T11:50;a;1\n")
        limits = self.write("l.json", "{}")
        got = self.run_it(["-m", "coldstore"], readings, "--limits", limits, "--now", "2026-04-11T12:00", cwd=project)
        self.assertEqual(
            got, ("b          3.0 .. 3.0     no limit\n0 of 1 sensors in alarm\n", "line 7: ignored\nline 40: ignored\n", 0)
        )


class SameAsBefore(InFolder):
    def same(self, readings, limits, state, now, name):
        r, l = self.write("r.csv", readings), self.write("l.json", json.dumps(limits))
        results = []
        for how in (["-c", ORIGINAL], ["-m", "coldstore"]):
            if os.path.exists(self.path("s.json")):
                os.remove(self.path("s.json"))
            if state is not None:
                self.write("s.json", state)
                os.utime(self.path("s.json"), (1_000_000_000, 1_000_000_000))
            got = self.run_it(how, r, "--limits", l, "--state", self.path("s.json"), "--now", now)
            untouched = state is not None and os.stat(self.path("s.json")).st_mtime == 1_000_000_000
            results.append((*got, self.read("s.json"), untouched))
        self.assertEqual(results[1], results[0], name)

    def test_many_nights(self):
        for seed in range(24):
            rng = random.Random(seed)
            now = datetime(2026, 4, 11, 0, 20)
            lines = ["time;sensor;celsius"] if rng.random() < 0.7 else []
            for _ in range(rng.randint(3, 40)):
                time = now - timedelta(minutes=rng.randint(-10, 90))
                value = f"{rng.uniform(-2, 8):.1f}"
                lines.append(f"{time.isoformat(timespec='minutes')};{rng.choice(['a', 'bb', 'zoo', 'dock'])};{value}")
                if rng.random() < 0.1:
                    lines.append(rng.choice(["", "x;y", "2026-04-11;;3", "time;sensor;celsius", "2026-04-10T23:59;a;4,75"]))
            limits = {"zoo": {"max": 5.0, "minutes": rng.choice([0, 5, 30])}, "a": {"max": 3.5}, "ghost": {"max": 1}}
            state = rng.choice([None, "[]", '["ghost"]', '["zoo", "ghost", "a"]', '["a", "ghost", "zoo"]', '["old", "bb"]'])
            self.same("\n".join(lines) + "\n", limits, state, now.isoformat(), f"seed {seed}")

    def test_readings_that_are_not_finite(self):
        for odd in ("nan", "inf", "-inf"):
            for values in ((6, odd, 4), (odd, 6, 6), (6, 6, odd), (odd, 1, 2), (1, odd, 2)):
                lines = "".join(f"2026-04-11T11:{30 + 10 * i:02};a;{v}\n" for i, v in enumerate(values))
                self.same(lines, {"a": {"max": 5}}, None, "2026-04-11T12:00", f"{values}")

    def test_first_line_with_blanks(self):
        for first in ("  time;sensor;celsius  ", "time ; sensor ; celsius", "\ttime;sensor;celsius"):
            self.same(f"{first}\n2026-04-11T11:50;a;1\n", {}, None, "2026-04-11T12:00", first)

    def test_state_that_did_not_change(self):
        readings = "2026-04-11T11:50;a;1\n"
        for state in (None, "[]", '["gone"]', '[ "a" ]'):
            self.same(readings, {"a": {"max": 5}}, state, "2026-04-11T12:00", state)
            self.same(readings, {"a": {"max": 5}}, state, "2026-04-11T13:00", state)

    def test_no_usable_reading(self):
        for readings in ("", "time;sensor;celsius\n", "\nnothing\n;;\n"):
            self.same(readings, {"a": {"max": 5}}, '["a"]', "2026-04-11T12:00", readings)

    def test_only_later_readings(self):
        self.same("2026-04-11T12:01;a;9\n2026-04-11T12:01;b;9\n", {"a": {"max": 5}}, None, "2026-04-11T12:00", "later")

    def test_present_time_without_now(self):
        readings = self.write("r.csv", f"{(datetime.now() - timedelta(minutes=5)).isoformat()};a;1\n")
        limits = self.write("l.json", '{"a": {"max": 5}}')
        got = self.run_it(["-m", "coldstore"], readings, "--limits", limits)
        self.assertEqual(got, ("a          1.0 .. 1.0     ok\n0 of 1 sensors in alarm\n", "", 0))


class Errors(InFolder):
    def test_files_that_cannot_be_read(self):
        limits = self.write("l.json", "{}")
        for args in (["missing.csv", "--limits", limits], ["missing.csv", "--limits", "missing.json"]):
            name = "missing.json" if "missing.json" in args else "missing.csv"
            self.assertEqual(self.run_it(["-m", "coldstore"], *args), ("", f"cannot read {name}\n", 2))

    def test_wrong_options(self):
        out, err, code = self.run_it(["-m", "coldstore"], "samples/night.csv")
        self.assertEqual((out, code), ("", 2))
        self.assertIn("--limits", err)
