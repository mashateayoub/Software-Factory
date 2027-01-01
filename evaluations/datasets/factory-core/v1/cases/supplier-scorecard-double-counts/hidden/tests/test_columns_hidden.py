import csv
import io
import os
import random
import sqlite3
import subprocess
import sys
import tempfile
import unittest

from purchasing.scorecard import scorecard

SCHEMA = """
CREATE TABLE suppliers (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE items (sku TEXT PRIMARY KEY, name TEXT NOT NULL, list_cents INTEGER);
CREATE TABLE orders (id INTEGER PRIMARY KEY, supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  ordered_at TEXT NOT NULL, promised_on TEXT, cancelled_on TEXT);
CREATE TABLE order_lines (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  sku TEXT NOT NULL, quantity INTEGER NOT NULL, unit_cents INTEGER);
CREATE TABLE deliveries (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  delivered_on TEXT NOT NULL);
CREATE TABLE claims (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  amount_cents INTEGER NOT NULL, settled_on TEXT);
"""


class Roastery(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.executescript(SCHEMA)
        self.conn.executescript(
            "INSERT INTO suppliers VALUES (1, 'Alder'), (2, 'Birch'), (3, 'Cedar'), (4, 'Dune'), (5, 'Elm');"
            "INSERT INTO items VALUES ('A', 'a', 100), ('B', 'b', NULL), ('F', 'free', 0);"
        )
        self.last = 0

    def tearDown(self):
        self.conn.close()

    def order(self, supplier, at="2026-02-10T08:00:00", promised=None, cancelled=None, lines=(), arrived=(), claims=()):
        self.last += 1
        self.conn.execute("INSERT INTO orders VALUES (?, ?, ?, ?, ?)", (self.last, supplier, at, promised, cancelled))
        for sku, quantity, unit in lines:
            self.conn.execute("INSERT INTO order_lines VALUES (NULL, ?, ?, ?, ?)", (self.last, sku, quantity, unit))
        for day in arrived:
            self.conn.execute("INSERT INTO deliveries VALUES (NULL, ?, ?)", (self.last, day))
        for cents, day in claims:
            self.conn.execute("INSERT INTO claims VALUES (NULL, ?, ?, ?)", (self.last, cents, day))

    def card(self, first="2026-02-01", last="2026-02-28", as_of="2026-03-10"):
        return scorecard(self.conn, first, last, as_of)

    def of(self, name, *columns, **days):
        row = next(r for r in self.card(**days) if r["supplier"] == name)
        return tuple(row[c] for c in columns)


class Sums(Roastery):
    def test_nothing_is_counted_twice(self):
        self.order(
            1,
            lines=[("A", 2, 50), ("A", 1, 70), ("X", 3, 10)],
            arrived=["2026-02-11", "2026-02-12"],
            claims=[(5, "2026-02-20"), (6, "2026-02-21")],
        )
        self.order(1, lines=[("A", 1, 1)])
        self.assertEqual(self.of("Alder", "orders", "spend_cents", "credit_cents", "unpriced_lines"), (2, 201, 11, 0))

    def test_prices(self):
        # Own price, list price, no list price, not in the list, a price of zero on the line and in the list.
        self.order(1, lines=[("A", 2, 90), ("A", 2, None), ("B", 5, None), ("X", 7, None), ("A", 4, 0), ("F", 3, None)])
        self.assertEqual(self.of("Alder", "spend_cents", "unpriced_lines"), (380, 2))

    def test_an_order_without_lines_or_deliveries_is_an_order(self):
        self.order(2)
        self.assertEqual(self.of("Birch", "rank", "orders", "spend_cents", "unpriced_lines"), (1, 1, 0, 0))

    def test_claims_count_when_settled(self):
        self.order(1, claims=[(5, None), (7, "2026-03-10"), (9, "2026-03-11")])
        self.assertEqual(self.of("Alder", "credit_cents"), (7,))


class Period(Roastery):
    def test_first_and_last_day_count_fully(self):
        for at in ("2026-01-31T23:59:59", "2026-02-01T00:00:00", "2026-02-28T00:00:00", "2026-02-28T23:59:59", "2026-03-01T00:00:00"):
            self.order(1, at=at, lines=[("A", 1, 1)])
        self.assertEqual(self.of("Alder", "orders", "spend_cents"), (3, 3))
        self.assertEqual(self.of("Alder", "orders", first="2026-02-28"), (2,))

    def test_cancelled_orders(self):
        self.order(1, cancelled="2026-02-12", lines=[("A", 1, 1)], promised="2026-02-11", claims=[(1, "2026-02-13")])
        self.order(1, cancelled="2026-03-10", lines=[("A", 1, 10)])
        self.order(1, cancelled="2026-03-11", lines=[("A", 1, 100)])
        self.assertEqual(self.of("Alder", "orders", "spend_cents", "credit_cents", "late_orders"), (1, 100, 0, 0))


class Punctuality(Roastery):
    def test_the_last_delivery_decides(self):
        self.order(1, promised="2026-02-15", arrived=["2026-02-14", "2026-02-16"], lines=[("A", 1, 1), ("A", 1, 1)])
        self.order(1, promised="2026-02-15", arrived=["2026-02-15", "2026-02-12"])
        self.order(1, promised="2026-02-15", arrived=["2026-02-15"])
        self.assertEqual(self.of("Alder", "late_orders", "on_time_pct"), (1, 66.7))

    def test_orders_without_a_delivery(self):
        self.order(1, promised="2026-03-09")
        self.order(2, promised="2026-03-10")
        self.order(3, promised=None, arrived=["2026-03-01"])
        self.order(4, promised="2026-03-01", arrived=["2026-03-11"])
        self.order(5, promised="2026-03-12", arrived=["2026-03-10", "2026-03-15"])
        self.assertEqual(
            [self.of(n, "late_orders", "on_time_pct") for n in ("Alder", "Birch", "Cedar", "Dune", "Elm")],
            [(1, 0.0), (0, None), (0, None), (1, 0.0), (0, 100.0)],
        )

    def test_orders_that_are_not_judged_do_not_change_the_share(self):
        self.order(1, promised="2026-02-15", arrived=["2026-02-15"])
        self.order(1, promised="2026-02-15", arrived=["2026-02-17"])
        self.order(1, arrived=["2026-02-17"])
        self.order(1, promised="2026-03-20")
        self.assertEqual(self.of("Alder", "orders", "late_orders", "on_time_pct"), (4, 1, 50.0))

    def test_a_half_is_rounded_up(self):
        for i in range(16):
            self.order(1, promised="2026-02-15", arrived=["2026-02-15" if i == 0 else "2026-02-16"])
        self.assertEqual(self.of("Alder", "on_time_pct"), (6.3,))


class Ranking(Roastery):
    def test_ties_and_suppliers_without_orders(self):
        self.conn.execute("INSERT INTO suppliers VALUES (6, 'Aspen'), (7, 'Birch')")
        for supplier, cents in ((3, 500), (7, 300), (2, 300), (1, 300), (5, 200)):
            self.order(supplier, lines=[("A", 1, cents)])
        self.order(7, at="2025-01-01T00:00:00", lines=[("A", 1, 999)], claims=[(77, "2025-01-02")])
        self.conn.execute("UPDATE orders SET promised_on = '2026-02-10' WHERE supplier_id = 7")
        self.assertEqual(
            [(r["rank"], r["supplier"], r["late_orders"]) for r in self.card()],
            [(1, "Cedar", 0), (2, "Alder", 0), (2, "Birch", 0), (2, "Birch", 1), (5, "Elm", 0), (None, "Aspen", 0), (None, "Dune", 0)],
        )

    def test_a_supplier_without_orders_has_zeros(self):
        self.order(1, at="2025-02-10T08:00:00", promised="2025-02-11", lines=[("A", 1, 1), ("X", 1, None)], claims=[(5, "2025-03-01")])
        self.assertEqual(
            self.card()[0],
            {
                "rank": None,
                "supplier": "Alder",
                "orders": 0,
                "spend_cents": 0,
                "unpriced_lines": 0,
                "credit_cents": 0,
                "late_orders": 0,
                "on_time_pct": None,
            },
        )
        self.assertEqual(len(self.card()), 5)

    def test_no_spend_still_has_a_rank(self):
        self.order(1, lines=[("A", 1, 5)])
        self.order(2, lines=[("X", 1, None)])
        self.assertEqual([r["rank"] for r in self.card()], [1, 2, None, None, None])


class Together(Roastery):
    """Many random orders, counted again in plain Python."""

    def test_agrees_with_counting_by_hand(self):
        rnd = random.Random(20260310)
        day = lambda lo=1, hi=28: f"2026-0{rnd.choice([2, 3])}-{rnd.randint(lo, hi):02d}"
        orders = []
        for _ in range(160):
            o = {
                "supplier": rnd.randint(1, 4),
                "at": f"2026-0{rnd.choice([1, 2, 2, 3])}-{rnd.randint(1, 28):02d}T{rnd.randint(0, 23):02d}:15:00",
                "promised": rnd.choice([None, day(), day()]),
                "cancelled": rnd.choice([None, None, None, None, day()]),
                "lines": [
                    (rnd.choice("ABFX"), rnd.randint(1, 5), rnd.choice([None, rnd.randint(0, 40)]))
                    for _ in range(rnd.randint(0, 3))
                ],
                "arrived": [day() for _ in range(rnd.randint(0, 3))],
                "claims": [(rnd.randint(1, 30), rnd.choice([None, day()])) for _ in range(rnd.randint(0, 2))],
            }
            orders.append(o)
            self.order(**o)
        as_of, price = "2026-03-10", {"A": 100, "F": 0}
        for supplier, name in ((1, "Alder"), (2, "Birch"), (3, "Cedar"), (4, "Dune")):
            mine = [
                o
                for o in orders
                if o["supplier"] == supplier
                and o["at"].startswith("2026-02")
                and not (o["cancelled"] and o["cancelled"] <= as_of)
            ]
            spend = unpriced = credit = late = on_time = 0
            for o in mine:
                for sku, quantity, unit in o["lines"]:
                    unit = price.get(sku) if unit is None else unit
                    if unit is None:
                        unpriced += 1
                    else:
                        spend += quantity * unit
                credit += sum(c for c, d in o["claims"] if d and d <= as_of)
                arrived = [d for d in o["arrived"] if d <= as_of]
                if o["promised"] and arrived:
                    late, on_time = (late + 1, on_time) if max(arrived) > o["promised"] else (late, on_time + 1)
                elif o["promised"] and o["promised"] < as_of:
                    late += 1
            self.assertEqual(
                self.of(name, "orders", "spend_cents", "unpriced_lines", "credit_cents", "late_orders"),
                (len(mine), spend, unpriced, credit, late),
            )
            self.assertAlmostEqual(self.of(name, "on_time_pct")[0], 100 * on_time / (late + on_time), delta=0.0501)


class CommandLine(unittest.TestCase):
    def test_prints_csv(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "data.db")
            conn = sqlite3.connect(path)
            conn.executescript(
                SCHEMA
                + """
                INSERT INTO suppliers VALUES (1, 'Paper, Tin');
                INSERT INTO orders VALUES (1, 1, '2026-02-01T10:30:00', '2026-02-03', NULL);
                INSERT INTO order_lines VALUES (1, 1, 'BAG-1', 1000, 11);
                INSERT INTO deliveries VALUES (1, 1, '2026-02-03');
                INSERT INTO claims VALUES (1, 1, 100, '2026-02-09');
                """
            )
            conn.close()
            out = subprocess.run(
                [sys.executable, "-m", "purchasing", path, "2026-01-01", "2026-03-31", "--as-of", "2026-04-10"],
                capture_output=True,
                text=True,
                check=True,
            ).stdout
        self.assertEqual(
            list(csv.reader(io.StringIO(out))),
            [
                "rank supplier orders spend_cents unpriced_lines credit_cents late_orders on_time_pct".split(),
                ["1", "Paper, Tin", "1", "11000", "0", "100", "0", "100.0"],
            ],
        )


if __name__ == "__main__":
    unittest.main()
