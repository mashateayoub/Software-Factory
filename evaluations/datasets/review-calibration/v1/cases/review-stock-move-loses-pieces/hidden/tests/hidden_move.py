import unittest

from src.bins import Bins
from src.move import move


class Move(unittest.TestCase):
    def test_unknown_target_changes_nothing(self):
        bins = Bins({"A1": {"nut": 3}})
        with self.assertRaises(KeyError):
            move(bins, "nut", "A1", "Z9", 2)
        self.assertEqual(bins.count("A1", "nut"), 3)
