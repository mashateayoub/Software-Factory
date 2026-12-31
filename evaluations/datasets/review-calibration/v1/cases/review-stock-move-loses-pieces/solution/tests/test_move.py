import unittest

from src.bins import Bins
from src.move import move


class MoveTest(unittest.TestCase):
    def test_move(self):
        bins = Bins({"A1": {"nut": 3}, "B2": {}})
        move(bins, "nut", "A1", "B2", 2)
        self.assertEqual((bins.count("A1", "nut"), bins.count("B2", "nut")), (1, 2))

    def test_a_move_that_raises_changes_nothing(self):
        bins = Bins({"A1": {"nut": 3}})
        for target, quantity, error in (("Z9", 2, KeyError), ("A1", 4, ValueError)):
            with self.assertRaises(error):
                move(bins, "nut", "A1", target, quantity)
            self.assertEqual(bins.count("A1", "nut"), 3)

    def test_move_to_the_same_bin(self):
        bins = Bins({"A1": {"nut": 3}})
        move(bins, "nut", "A1", "A1", 2)
        self.assertEqual(bins.count("A1", "nut"), 3)
