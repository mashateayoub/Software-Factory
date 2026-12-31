import unittest
from datetime import date

from hire import Catalogue, Line, UnknownExtra, UnknownItem, build_quote

MARCH = date(2026, 3, 2)
JULY = date(2026, 7, 6)


class QuoteTest(unittest.TestCase):
    def setUp(self):
        self.catalogue = Catalogue("data/catalogue.json")

    def test_uses_the_tier_for_the_number_of_days(self):
        for days, amount in [(1, 14500), (4, 4 * 14500), (5, 5 * 11990), (20, 20 * 9900)]:
            quote = build_quote(self.catalogue, "mini-digger", MARCH, days)
            self.assertEqual(quote.lines[0], Line(f"Mini digger 1.8 t, {days} days", amount))

    def test_summer_costs_more_per_day(self):
        quote = build_quote(self.catalogue, "light-tower", JULY, 2)
        self.assertEqual(quote.total, 2 * 5992)

    def test_included_extras_come_first(self):
        quote = build_quote(self.catalogue, "mini-digger", MARCH, 1, ["delivery"])
        self.assertEqual(quote.lines[1:], (Line("cleaning", 3500), Line("delivery", 8500)))
        self.assertEqual(quote.total, 14500 + 3500 + 8500)

    def test_delivery_is_free_for_long_hires(self):
        quote = build_quote(self.catalogue, "light-tower", MARCH, 14, ["delivery"])
        self.assertEqual(quote.lines[1], Line("delivery", 0))

    def test_refuses_what_it_does_not_know(self):
        with self.assertRaises(UnknownItem):
            build_quote(self.catalogue, "crane", MARCH, 1)
        with self.assertRaises(UnknownExtra):
            build_quote(self.catalogue, "light-tower", MARCH, 1, ["breaker"])
        with self.assertRaises(ValueError):
            build_quote(self.catalogue, "light-tower", MARCH, 0)

    def test_a_quote_does_not_change_the_next_one(self):
        requests = [
            ("mini-digger", MARCH, 3, []),
            ("mini-digger", JULY, 3, ["breaker"]),
            ("mini-digger", MARCH, 14, ["delivery"]),
            ("mini-digger", MARCH, 3, ["delivery"]),
        ]
        alone = [build_quote(Catalogue("data/catalogue.json"), *r) for r in requests]
        self.assertEqual([build_quote(self.catalogue, *r) for r in requests + requests], alone + alone)


if __name__ == "__main__":
    unittest.main()
