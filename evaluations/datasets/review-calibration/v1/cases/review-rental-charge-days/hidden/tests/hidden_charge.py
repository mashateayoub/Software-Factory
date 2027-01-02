import unittest
from datetime import date

from src.charge import charge


class Charge(unittest.TestCase):
    def test_both_ends(self):
        self.assertEqual(charge("drill", date(2026, 5, 1), date(2026, 5, 1)), 8)
        self.assertEqual(charge("mixer", date(2026, 4, 30), date(2026, 5, 2)), 75)
