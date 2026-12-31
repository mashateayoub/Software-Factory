import unittest
from datetime import date

from reorder import stock

TODAY = date(2026, 3, 2)


def good(**changes):
    values = {"item": "rice", "supplier": "millhouse", "on_hand": 0, "per_day": 2, "pack": 10, "expires": None}
    return stock.Good(**{**values, **changes})


class OrdersTest(unittest.TestCase):
    def test_full_packs(self):
        self.assertEqual(stock.orders([good(on_hand=5)], TODAY, days=10), [("rice", "millhouse", 2, 20)])

    def test_expired_goods_are_not_stock(self):
        old = good(on_hand=100, expires=date(2026, 3, 1))
        self.assertEqual(stock.orders([old], TODAY, days=5)[0].packs, 1)
        self.assertEqual(stock.orders([old._replace(expires=TODAY)], TODAY, days=5), [])


class ExpiringTest(unittest.TestCase):
    def test_states(self):
        goods = [good(item="b", on_hand=1, expires=date(2026, 3, 4)), good(item="a", on_hand=1, expires=date(2026, 3, 1))]
        self.assertEqual([r.state for r in stock.expiring(goods, TODAY, 2)], ["expired", "expires"])
        self.assertEqual(len(stock.expiring(goods, TODAY, 1)), 1)


if __name__ == "__main__":
    unittest.main()
