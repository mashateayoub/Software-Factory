import unittest

from src.days import by_day
from src.events import load_events


class DaysTest(unittest.TestCase):
    def test_two_days(self):
        events = load_events([("b", "2026-05-02T09:00"), ("a", "2026-05-01T10:00")])
        self.assertEqual([str(day) for day, _ in by_day(events)], ["2026-05-01", "2026-05-02"])
