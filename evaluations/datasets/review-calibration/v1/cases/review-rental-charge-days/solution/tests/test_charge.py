import unittest
from datetime import date

from src.charge import charge


class ChargeTest(unittest.TestCase):
    def test_both_days_are_charged(self):
        self.assertEqual(charge("drill", date(2026, 5, 1), date(2026, 5, 1)), 8)
        self.assertEqual(charge("drill", date(2026, 5, 1), date(2026, 5, 3)), 24)

    def test_refuses_the_wrong_order(self):
        with self.assertRaises(ValueError):
            charge("drill", date(2026, 5, 2), date(2026, 5, 1))
