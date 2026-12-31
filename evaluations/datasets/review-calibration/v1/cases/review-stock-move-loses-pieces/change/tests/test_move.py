import unittest

from src.bins import Bins
from src.move import move


class MoveTest(unittest.TestCase):
    def test_move(self):
        bins = Bins({"A1": {"nut": 3}, "B2": {}})
        move(bins, "nut", "A1", "B2", 2)
        self.assertEqual((bins.count("A1", "nut"), bins.count("B2", "nut")), (1, 2))
