"""Runs tests/test_waitlist.py in a copy of the project, with several versions of courses/waitlist.py."""

import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def version(name):
    with open(os.path.join(HERE, f"waitlist_{name}.txt"), encoding="utf-8") as f:
        return f.read()


def run_tests(source):
    """Whether the tests pass with this source, and what they said."""
    with tempfile.TemporaryDirectory() as folder:
        project = os.path.join(folder, "project")
        shutil.copytree(ROOT, project, ignore=shutil.ignore_patterns("checks", "__pycache__", ".git"))
        with open(os.path.join(project, "courses", "waitlist.py"), "w", encoding="utf-8") as f:
            f.write(source)
        r = subprocess.run(
            [sys.executable, "-m", "unittest", "tests.test_waitlist"],
            cwd=project,
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
            capture_output=True,
            text=True,
            timeout=30,
        )
    ran = re.search(r"^Ran (\d+) tests? in", r.stderr, re.M)
    skipped = re.search(r"skipped=(\d+)", r.stderr)
    really = int(ran.group(1)) - int(skipped.group(1) if skipped else 0) if ran else 0
    return r.returncode == 0 and really > 0, r.stderr[-3000:]


class Runner(unittest.TestCase):
    def passes(self, source):
        self.assertTrue(os.path.exists(os.path.join(ROOT, "tests", "test_waitlist.py")), "tests/test_waitlist.py is missing")
        ok, output = run_tests(source)
        self.assertTrue(ok, f"the tests do not pass with code that follows the document:\n{output}")

    def notices(self, *changes):
        source = version("present")
        # Tests that fail on the right code notice nothing.
        self.passes(source)
        for name, old, new in changes:
            with self.subTest(name):
                self.assertEqual(source.count(old), 1, "this version is not broken")
                ok, _ = run_tests(source.replace(old, new))
                self.assertFalse(ok, f"the tests pass although {name}")


class Present(Runner):
    def test_present_code(self):
        self.passes(version("present"))


class Rewrite(Runner):
    def test_other_code(self):
        self.passes(version("rewrite"))


class BrokenPlaces(Runner):
    def test_places(self):
        self.notices(
            ("one person too many is booked", "< self.places", "<= self.places"),
            ("nobody is booked at once", "< self.places", "< 0"),
            ("an offered place counts as free", " + len(self._offers) <", " <"),
        )

    def test_order(self):
        self.notices(
            ("members have no priority", "(members or self._waiting)[0]", "self._waiting[0]"),
            ("the last to join comes first", "(members or self._waiting)[0]", "(members or self._waiting)[-1]"),
            ("the last member comes first", "(members or self._waiting)[0]", "members[-1] if members else self._waiting[0]"),
            ("the last of the others comes first", "(members or self._waiting)[0]", "members[0] if members else self._waiting[-1]"),
        )

    def test_once_only(self):
        self.notices(
            ("a waiting person can join twice", "if self.status(person) is not None:", 'if self.status(person) in ("booked", "offered"):'),
            ("a booked person can join twice", "if self.status(person) is not None:", 'if self.status(person) in ("waiting", "offered"):'),
            ("an offered person can join twice", "if self.status(person) is not None:", 'if self.status(person) in ("waiting", "booked"):'),
            (
                "who left cannot join again",
                "        status = self.status(person)\n",
                "        status = self.status(person)\n        self.__dict__.setdefault('gone', set()).add(person)\n"
                "        self.status = lambda p: 'gone' if p in self.gone else type(self).status(self, p)\n",
            ),
        )

    def test_leaving(self):
        self.notices(
            ("a place of somebody who leaves stays empty", "        return self._offer_place(at)\n", "        return None\n"),
            (
                "a waiting person who leaves causes an offer",
                "if w[0] != person]\n            return None",
                "if w[0] != person]\n            return self._offer_place(at)",
            ),
            (
                "an offer that is given back is not passed on",
                "            del self._offers[person]\n        return self",
                "            del self._offers[person]\n            return None\n        return self",
            ),
            ("leave does not say who gets the offer", "        return self._offer_place(at)\n", "        self._offer_place(at)\n"),
            ("somebody unknown can leave", "            raise KeyError(person)", "            return None"),
            ("the next one is booked without an offer", "        self._offers[chosen[0]] = at\n", "        self._booked.add(chosen[0])\n"),
        )


class BrokenOffers(Runner):
    def test_length(self):
        self.notices(
            ("an offer ends one moment early", "> self.offer_lasts", ">= self.offer_lasts"),
            ("an offer never ends", "at - self._offers[person] > self.offer_lasts", "False"),
            ("every offer lasts 24 hours", "self.offer_lasts = offer_lasts", "self.offer_lasts = timedelta(hours=24)"),
            ("an offer lasts 48 hours by default", "offer_lasts=timedelta(hours=24)", "offer_lasts=timedelta(hours=48)"),
        )

    def test_accept(self):
        self.notices(
            ("an ended offer can be accepted", "if self._ended(person, at):", "if False:"),
            (
                "a waiting person can accept",
                '            raise ValueError(f"{person} has no offer")',
                "            if self.status(person) != 'waiting':\n                raise ValueError(person)\n"
                "            self._waiting = [w for w in self._waiting if w[0] != person]\n            self._offers[person] = at",
            ),
            (
                "accept takes an ended offer away",
                "        if self._ended(person, at):\n",
                "        if self._ended(person, at):\n            del self._offers[person]\n",
            ),
            ("an accepted offer can still end", "        del self._offers[person]\n        self._booked", "        self._booked"),
        )

    def test_expire(self):
        self.notices(
            (
                "who let an offer end goes back to the list",
                "        return ended\n",
                "        self._waiting += [(p, False) for p in ended]\n        return ended\n",
            ),
            ("places of ended offers stay empty", "            self._offer_place(at)\n        return ended", "            pass\n        return ended"),
            ("only one place is offered again", "        for _ in ended:\n", "        for _ in ended[:1]:\n"),
            ("only one offer ends", "if self._ended(person, at)]\n", "if self._ended(person, at)][:1]\n"),
            ("expire returns nothing", "        return ended\n", ""),
            ("expire returns the newest offer first", "        return ended\n", "        return ended[::-1]\n"),
            ("expire ends every offer", "for person in self._offers if self._ended(person, at)]", "for person in self._offers]"),
            (
                "an offer made by expire starts when the old one ended",
                "        for person in ended:\n            del self._offers[person]\n        for _ in ended:\n            self._offer_place(at)\n",
                "        for person in ended:\n            self._offer_place(self._offers.pop(person) + self.offer_lasts)\n",
            ),
        )
