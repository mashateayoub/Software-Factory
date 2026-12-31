import unittest

from src.bins import Bins


class BinsTest(unittest.TestCase):
    def test_count(self):
        self.assertEqual(Bins({"A1": {"nut": 3}}).count("A1", "nut"), 3)
