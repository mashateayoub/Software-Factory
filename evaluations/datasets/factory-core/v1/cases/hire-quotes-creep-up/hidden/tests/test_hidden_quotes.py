import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import date
from itertools import permutations

from hire import Catalogue, Line, UnknownExtra, build_quote

FILE = "data/catalogue.json"
MARCH = date(2026, 3, 2)
JULY = date(2026, 7, 6)


class SummerPrices(unittest.TestCase):
    def test_the_same_request_gives_the_same_quote_all_day(self):
        catalogue = Catalogue(FILE)
        for _ in range(5):
            self.assertEqual(build_quote(catalogue, "light-tower", JULY, 2).total, 2 * 5992)
            self.assertEqual(build_quote(catalogue, "mini-digger", JULY, 6).lines[0].amount, 6 * 13789)

    def test_a_summer_quote_does_not_change_a_spring_quote(self):
        catalogue = Catalogue(FILE)
        build_quote(catalogue, "light-tower", JULY, 2)
        self.assertEqual(build_quote(catalogue, "light-tower", MARCH, 2).total, 2 * 5210)
        self.assertEqual(build_quote(catalogue, "light-tower", MARCH, 7).total, 7 * 3930)

    def test_the_requests_file(self):
        out = subprocess.run(
            [sys.executable, "-m", "hire", FILE, "data/requests.jsonl"], capture_output=True, text=True, check=True
        ).stdout
        self.assertEqual(
            out.splitlines(),
            [
                "2026-07-06  Light tower, 2 days  119.84  (no extras)",
                "2026-07-06  Mini digger 1.8 t, 3 days  535.25  (cleaning)",
                "2026-07-06  Light tower, 2 days  119.84  (no extras)",
                "2026-03-02  Light tower, 2 days  104.20  (no extras)",
            ],
        )


class Independent(unittest.TestCase):
    def test_extras_of_one_customer_are_not_on_the_quote_of_the_next(self):
        catalogue = Catalogue(FILE)
        build_quote(catalogue, "mini-digger", MARCH, 1, ["breaker", "delivery"])
        quote = build_quote(catalogue, "mini-digger", MARCH, 1)
        self.assertEqual(quote.lines[1:], (Line("cleaning", 3500),))
        self.assertEqual(quote.total, 14500 + 3500)

    def test_a_long_hire_does_not_make_delivery_free_for_others(self):
        catalogue = Catalogue(FILE)
        self.assertEqual(build_quote(catalogue, "light-tower", MARCH, 20, ["delivery"]).lines[1], Line("delivery", 0))
        self.assertEqual(build_quote(catalogue, "light-tower", MARCH, 2, ["delivery"]).lines[1], Line("delivery", 6000))

    def test_a_refused_request_leaves_nothing_behind(self):
        catalogue = Catalogue(FILE)
        with self.assertRaises(UnknownExtra):
            build_quote(catalogue, "light-tower", JULY, 15, ["fuel", "breaker"])
        self.assertEqual(build_quote(catalogue, "light-tower", MARCH, 1).lines, (Line("Light tower, 1 days", 5210),))

    def test_any_order_of_requests_gives_the_same_quotes(self):
        requests = [
            ("mini-digger", JULY, 3, ("delivery",)),
            ("mini-digger", MARCH, 14, ("breaker", "delivery")),
            ("mini-digger", MARCH, 3, ("delivery", "operator-course")),
            ("light-tower", JULY, 14, ("delivery", "fuel")),
            ("light-tower", MARCH, 2, ("delivery",)),
        ]
        alone = {r: build_quote(Catalogue(FILE), *r) for r in requests}
        for order in permutations(requests):
            catalogue = Catalogue(FILE)
            for request in order:
                self.assertEqual(build_quote(catalogue, *request), alone[request])


class ReadOnce(unittest.TestCase):
    def test_quotes_go_on_when_the_file_is_gone_or_changed(self):
        with open(FILE, encoding="utf-8") as file:
            items = json.load(file)
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "catalogue.json")
            with open(path, "w", encoding="utf-8") as file:
                json.dump(items, file)
            catalogue = Catalogue(path)
            before = build_quote(catalogue, "light-tower", MARCH, 2)
            items["light-tower"]["tiers"][0]["per_day"] = 1
            with open(path, "w", encoding="utf-8") as file:
                json.dump(items, file)
            self.assertEqual(build_quote(catalogue, "light-tower", MARCH, 2), before)
            os.remove(path)
            self.assertEqual(build_quote(catalogue, "light-tower", MARCH, 2), before)
            self.assertEqual(build_quote(catalogue, "mini-digger", MARCH, 1).total, 14500 + 3500)


class FirstQuotes(unittest.TestCase):
    """Rules that already worked for the first quote of the day."""

    def test_an_extra_is_on_the_quote_once(self):
        quote = build_quote(Catalogue(FILE), "mini-digger", MARCH, 1, ["breaker", "cleaning", "breaker"])
        self.assertEqual([line.label for line in quote.lines[1:]], ["cleaning", "breaker"])

    def test_extras_follow_the_order_of_the_request(self):
        quote = build_quote(Catalogue(FILE), "light-tower", JULY, 14, ["fuel", "delivery"])
        self.assertEqual(quote.lines[1:], (Line("fuel", 2750), Line("delivery", 0)))

    def test_tiers_and_season(self):
        self.assertEqual(build_quote(Catalogue(FILE), "mini-digger", date(2026, 9, 30), 14).lines[0].amount, 14 * 11385)
        self.assertEqual(build_quote(Catalogue(FILE), "mini-digger", date(2026, 10, 1), 13).lines[0].amount, 13 * 11990)
        self.assertEqual(build_quote(Catalogue(FILE), "mini-digger", date(2026, 5, 1), 1).lines[0].amount, 16675)
