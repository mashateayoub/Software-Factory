import unittest

from src.days import by_day
from src.events import load_events


class Days(unittest.TestCase):
    def test_grouping(self):
        self.assertEqual(by_day([]), [])
        events = load_events([("late", "2026-05-01T18:00"), ("next", "2026-05-02T00:00"), ("early", "2026-05-01T00:00")])
        self.assertEqual([(str(d), [e["title"] for e in es]) for d, es in by_day(events)],
                         [("2026-05-01", ["early", "late"]), ("2026-05-02", ["next"])])
