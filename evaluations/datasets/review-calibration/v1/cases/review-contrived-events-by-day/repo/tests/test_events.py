import unittest

from src.events import load_events


class LoadTest(unittest.TestCase):
    def test_load(self):
        self.assertEqual(load_events([("a", "2026-05-01T10:00")])[0]["title"], "a")
