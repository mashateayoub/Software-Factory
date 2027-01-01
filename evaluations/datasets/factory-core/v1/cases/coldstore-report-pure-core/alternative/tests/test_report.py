import copy
import unittest
from datetime import datetime

from coldstore.report import build_report, parse_readings

NOW = datetime(2026, 3, 2, 6, 0)


def at(clock, sensor, celsius):
    return (datetime.fromisoformat(f"2026-03-02T{clock}"), sensor, celsius)


class ParseReadingsTest(unittest.TestCase):
    def test_numbers_of_ignored_lines(self):
        readings, bad = parse_readings(["time;sensor;celsius\n", "\n", "x\n", "2026-03-02T05:50;fish;1,5"])
        self.assertEqual(readings, [at("05:50", "fish", 1.5)])
        self.assertEqual(bad, [3])


class BuildReportTest(unittest.TestCase):
    def test_unsorted_readings_and_a_known_alarm(self):
        readings = [at("05:55", "fish", 1.0), at("05:30", "fish", 3.0), at("05:40", "fish", 3.0)]
        limits = {"fish": {"max": 2.0}}
        before = copy.deepcopy((readings, limits))
        report = build_report(readings, limits, ["fish", "dairy"], NOW)
        self.assertEqual(
            report,
            {
                "lines": [
                    "fish       1.0 .. 3.0     ALARM above 2.0 for 25 min",
                    "cleared: dairy",
                    "1 of 1 sensors in alarm",
                ],
                "alarms": ["fish"],
                "exit_code": 0,
            },
        )
        self.assertEqual((readings, limits), before)

    def test_silent_sensor(self):
        report = build_report([at("05:29", "fish", 1.0)], {"fish": {"max": 2.0}}, [], NOW)
        self.assertEqual(report["exit_code"], 1)
        self.assertIn("ALARM silent since 05:29 (new)", report["lines"][0])


if __name__ == "__main__":
    unittest.main()
