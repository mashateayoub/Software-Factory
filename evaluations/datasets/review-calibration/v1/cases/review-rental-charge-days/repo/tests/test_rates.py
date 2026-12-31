import unittest

from src.rates import DAY_RATE


class RatesTest(unittest.TestCase):
    def test_rates(self):
        self.assertEqual(DAY_RATE["drill"], 8)
