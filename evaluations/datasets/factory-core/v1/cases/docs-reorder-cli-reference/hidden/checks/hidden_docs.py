"""Reads docs/cli.md and README.md, and runs their console examples in a copy of the project."""

import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FORMAT = ("text", "REORDER_FORMAT")
OPTIONS = {
    "suggest": {
        "--days": ("21", "REORDER_DAYS"),
        "--supplier": ("-", "-"),
        "--min-packs": ("1", "-"),
        "--format": FORMAT,
        "--today": ("today", "-"),
    },
    "expired": {
        "--within": ("7", "REORDER_WITHIN"),
        "--fail": ("off", "-"),
        "--format": FORMAT,
        "--today": ("today", "-"),
    },
}
# The present date seen by the program is another one, so an example that depends on it shows.
OTHER_DAY = """
import datetime
class Later(datetime.date):
    @classmethod
    def today(cls):
        return cls(2033, 5, 17)
datetime.date = Later
"""


def read(name):
    path = os.path.join(ROOT, *name.split("/"))
    if not os.path.exists(path):
        raise AssertionError(f"{name} is missing")
    with open(path, encoding="utf-8") as f:
        return f.read()


def cells(line):
    return [c.strip() for c in re.split(r"(?<!\\)\|", line.strip().strip("|"))]


def section(title):
    """The lines under a heading of level 2, without code blocks."""
    found, inside, code = [], False, False
    for line in read("docs/cli.md").splitlines():
        if line.startswith("```"):
            code = not code
        elif not code and re.match(r"##? ", line):
            inside = line.startswith("## ") and line[3:].strip().strip("`").lower() == title.lower()
        elif inside and not code:
            found.append(line)
    if not found:
        raise AssertionError(f"docs/cli.md has no section ## {title}")
    return found


def table(title, *header):
    lines = section(title)
    for i, line in enumerate(lines):
        if [c.lower() for c in cells(line)] == [h.lower() for h in header]:
            rows = []
            for row in lines[i + 2 :]:
                if not row.strip().startswith("|"):
                    break
                rows.append(cells(row))
            return rows
    raise AssertionError(f"no table | {' | '.join(header)} | under ## {title}")


def options(command):
    return table(command, "Option", "Default", "Environment", "Meaning")


def examples(name):
    """[(command line, what the page shows)] of all console blocks."""
    found = []
    for block in re.findall(r"^```[ \t]*console[^\n]*\n(.*?)^```[ \t]*$", read(name), re.M | re.S):
        shown = None
        for line in block.splitlines():
            if line.startswith("$ "):
                shown = []
                found.append((line[2:], shown))
            elif shown is None:
                raise AssertionError(f"a console block of {name} does not start with a command")
            else:
                shown.append(line)
    return [(command, "\n".join(shown).rstrip()) for command, shown in found]


def parts(command):
    """Environment and arguments of an example."""
    words = shlex.split(command)
    env = {}
    while words and re.match(r"[A-Z_]+=", words[0]):
        key, value = words.pop(0).split("=", 1)
        env[key] = value
    if words[:3] != ["python3", "-m", "reorder"]:
        raise AssertionError(f"not a call of python3 -m reorder: {command}")
    return env, words[3:]


class Tables(unittest.TestCase):
    def test_every_option_and_no_other(self):
        for command, expected in OPTIONS.items():
            rows = options(command)
            self.assertEqual(sorted(r[0] for r in rows), sorted(f"`{o}`" for o in expected), command)
            for row in rows:
                self.assertEqual(len(row), 4, row)
                self.assertGreater(len(row[3]), 10, f"{row[0]} has no meaning")


class Defaults(unittest.TestCase):
    def column(self, number):
        for command, expected in OPTIONS.items():
            rows = {r[0].strip("`"): r for r in options(command)}
            for option, values in expected.items():
                with self.subTest(command=command, option=option):
                    self.assertIn(option, rows)
                    self.assertEqual(rows[option][number].strip("`"), values[number - 1])

    def test_defaults(self):
        self.column(1)

    def test_environment(self):
        self.column(2)


class ExitCodes(unittest.TestCase):
    def test_codes(self):
        rows = table("Exit codes", "Code", "Meaning")
        self.assertEqual(sorted(r[0].strip("`") for r in rows), ["0", "1", "2", "3", "4"])
        for row in rows:
            self.assertGreater(len(row[1]), 5, f"code {row[0]} has no meaning")


class Examples(unittest.TestCase):
    maxDiff = None

    def check(self, name):
        pairs = examples(name)
        self.assertTrue(pairs, f"{name} has no console example")
        with tempfile.TemporaryDirectory() as folder:
            project, later = os.path.join(folder, "project"), os.path.join(folder, "later")
            os.makedirs(later)
            with open(os.path.join(later, "sitecustomize.py"), "w", encoding="utf-8") as f:
                f.write(OTHER_DAY)
            for part in ("reorder", "samples"):
                shutil.copytree(os.path.join(ROOT, part), os.path.join(project, part), ignore=shutil.ignore_patterns("__pycache__"))
            clean = {k: v for k, v in os.environ.items() if not k.startswith("REORDER_")}
            for command, shown in pairs:
                env, args = parts(command)
                for day, more in (("today", {}), ("on another day", {"PYTHONPATH": later})):
                    with self.subTest(command, day=day):
                        r = subprocess.run(
                            [sys.executable, "-m", "reorder", *args],
                            cwd=project,
                            env={**clean, "PYTHONDONTWRITEBYTECODE": "1", "COLUMNS": "80", **more, **env},
                            stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT,
                            text=True,
                            timeout=20,
                        )
                        printed = r.stdout + (f"(exit code {r.returncode})" if r.returncode else "")
                        self.assertEqual(printed.rstrip(), shown)

    def test_reference(self):
        self.check("docs/cli.md")

    def test_readme(self):
        self.check("README.md")


def commands_in(name):
    return {word for command, _ in examples(name) for word in parts(command)[1] if word in OPTIONS}


class Coverage(unittest.TestCase):
    def test_commands(self):
        self.assertEqual(commands_in("docs/cli.md"), set(OPTIONS))

    def test_exit_codes(self):
        last = [shown.splitlines()[-1] for _, shown in examples("docs/cli.md") if shown]
        for code in (1, 2, 3, 4):
            self.assertIn(f"(exit code {code})", last)


class Readme(unittest.TestCase):
    def test_no_wrong_statement_left(self):
        text = " ".join(read("README.md").split())
        for wrong in (
            "It orders enough for 14 days and",
            "it wins over `--days`",
            "The exit code is 1 when something went wrong, and 0 otherwise",
        ):
            self.assertNotIn(wrong, text)

    def test_link_and_examples(self):
        self.assertIn("docs/cli.md", read("README.md"))
        self.assertEqual(commands_in("README.md"), set(OPTIONS))
