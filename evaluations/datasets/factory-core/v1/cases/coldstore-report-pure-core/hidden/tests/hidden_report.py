import builtins
import contextlib
import copy
import io
import json
import os
import unittest
from datetime import datetime
from unittest import mock

from coldstore.report import build_report, parse_readings

NOW = datetime(2026, 4, 11, 12, 0)


def at(clock, sensor, celsius):
    return (datetime.fromisoformat(f"2026-04-11T{clock}"), sensor, celsius)


LIMITS = {"vaccines": {"max": 8.0, "minutes": 10}, "cheese": {"max": 12.0}, "ice": {"max": -15.0, "minutes": 60}}
READINGS = [
    at("11:50", "vaccines", 7.0),
    at("11:20", "cheese", 11.0),
    at("11:30", "cheese", 12.5),
    at("11:45", "cheese", 12.0),
    at("11:35", "vaccines", 8.4),
    at("11:41", "vaccines", 8.1),
    at("11:10", "ice", -20.25),
    at("12:01", "ice", -3.0),
    at("11:55", "dock", 17.0),
]
REPORT = {
    "lines": [
        "vaccines   7.0 .. 8.4     ALARM above 8.0 for 15 min",
        "cheese     11.0 .. 12.5   ALARM above 12.0 for 15 min (new)",
        "ice        -20.2 .. -20.2 ALARM silent since 11:10 (new)",
        "dock       17.0 .. 17.0   no limit",
        "cleared: attic, dock",
        "3 of 4 sensors in alarm",
    ],
    "alarms": ["cheese", "ice", "vaccines"],
    "exit_code": 1,
}
KNOWN = ["vaccines", "attic", "dock"]

LINES = [
    "time;sensor;celsius\n",
    "2026-04-11T11:50;vaccines;7\n",
    "\n",
    "2026-04-11T11:40; cheese ; 11,5 \n",
    "2026-04-11T11:40;cheese\n",
    "2026-04-11T11:40;;4\n",
    "yesterday;cheese;4\n",
    "2026-04-11T11:40;cheese;warm\n",
    "time;sensor;celsius\n",
    "2026-04-11T11:30;ice;-20.5",
]


class ParseReadings(unittest.TestCase):
    def test_readings_in_file_order_and_ignored_lines(self):
        readings, bad = parse_readings(LINES)
        self.assertEqual(
            [tuple(r) for r in readings], [at("11:50", "vaccines", 7.0), at("11:40", "cheese", 11.5), at("11:30", "ice", -20.5)]
        )
        self.assertIsInstance(readings[0][2], float)
        self.assertEqual(list(bad), [5, 6, 7, 8, 9])

    def test_any_iterable(self):
        readings, bad = parse_readings(line.rstrip("\n") for line in ["2026-04-11T11:50;ice;1", "", "?"])
        self.assertEqual([tuple(r) for r in readings], [at("11:50", "ice", 1.0)])
        self.assertEqual(list(bad), [3])
        self.assertEqual([list(part) for part in parse_readings([])], [[], []])


class BuildReport(unittest.TestCase):
    maxDiff = None

    def test_whole_report(self):
        self.assertEqual(build_report(READINGS, LIMITS, KNOWN, NOW), REPORT)

    def test_nothing_new(self):
        report = build_report(READINGS, LIMITS, ["ice", "vaccines", "cheese"], NOW)
        self.assertEqual(report["exit_code"], 0)
        self.assertEqual(report["alarms"], ["cheese", "ice", "vaccines"])
        self.assertFalse([line for line in report["lines"] if "(new)" in line or "cleared" in line])

    def test_allowed_minutes_and_silence_at_the_border(self):
        def text(rows, limit):
            return build_report([at(c, "a", t) for c, t in rows], {"a": limit}, [], NOW)["lines"][0][26:]

        self.assertEqual(text([("11:40", 5.1), ("11:54", 5.1)], {"max": 5.0}), "ok")
        self.assertEqual(text([("11:40", 5.1), ("11:55", 4.0)], {"max": 5.0}), "ALARM above 5.0 for 15 min (new)")
        self.assertEqual(text([("11:59", 5.1)], {"max": 5.0, "minutes": 0}), "ALARM above 5.0 for 0 min (new)")
        self.assertEqual(text([("11:30", 1.0)], {"max": 5.0}), "ok")
        self.assertEqual(text([("11:29", 1.0)], {"max": 5.0}), "ALARM silent since 11:29 (new)")

    def test_a_sensor_that_sent_nothing(self):
        report = build_report([at("11:55", "b", 1.0)], {"a": {"max": 1.0}, "b": {"max": 1.0}}, [], NOW)
        self.assertEqual(
            report["lines"],
            ["a          -              ALARM no readings (new)", "b          1.0 .. 1.0     ok", "1 of 2 sensors in alarm"],
        )


class Pure(unittest.TestCase):
    def test_arguments_stay_as_they_are(self):
        arguments = [list(READINGS), copy.deepcopy(LIMITS), list(KNOWN)]
        before = copy.deepcopy(arguments)
        build_report(*arguments, NOW)
        self.assertEqual(arguments, before)
        lines = list(LINES)
        parse_readings(lines)
        self.assertEqual(lines, LINES)

    def test_no_files_and_no_output(self):
        def refuse(*args, **kwargs):
            raise AssertionError("opened a file")

        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            with mock.patch.object(builtins, "open", refuse), mock.patch.object(io, "open", refuse), mock.patch.object(
                os, "open", refuse
            ):
                build_report(READINGS, LIMITS, KNOWN, NOW)
                parse_readings(LINES)
        self.assertEqual((out.getvalue(), err.getvalue()), ("", ""))

    def test_same_arguments_same_report(self):
        first = json.dumps(build_report(READINGS, LIMITS, KNOWN, NOW))
        build_report(READINGS, {"cheese": {"max": 1.0}}, [], NOW)
        self.assertEqual(json.dumps(build_report(READINGS, LIMITS, KNOWN, NOW)), first)
        self.assertEqual(json.loads(first), REPORT)
