import unittest
from datetime import date

from src.charge import charge


class ChargeTest(unittest.TestCase):
    def test_refuses_the_wrong_order(self):
        with self.assertRaises(ValueError):
            charge("drill", date(2026, 5, 2), date(2026, 5, 1))
