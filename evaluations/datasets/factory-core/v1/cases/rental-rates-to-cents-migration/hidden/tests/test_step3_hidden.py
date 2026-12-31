import os
import sqlite3
import tempfile
import unittest

from rentals import db, service

# The schema as it is in the shops today, whatever happens to the files in migrations/.
STEP_2 = """
CREATE TABLE schema_steps (step INTEGER PRIMARY KEY);
CREATE TABLE tools (id INTEGER PRIMARY KEY, name TEXT NOT NULL, list_rate_cents INTEGER NOT NULL);
CREATE TABLE rentals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool_id INTEGER NOT NULL REFERENCES tools(id),
  customer TEXT NOT NULL,
  started_on TEXT NOT NULL,
  returned_on TEXT,
  daily_rate TEXT
);
CREATE INDEX rentals_by_customer ON rentals (customer, started_on);
CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  rental_id INTEGER NOT NULL REFERENCES rentals(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  paid_on TEXT NOT NULL
);
CREATE TABLE rental_log (id INTEGER PRIMARY KEY, rental_id INTEGER NOT NULL, event TEXT NOT NULL);
CREATE TRIGGER rental_returned AFTER UPDATE OF returned_on ON rentals
WHEN NEW.returned_on IS NOT OLD.returned_on
BEGIN
  INSERT INTO rental_log (rental_id, event) VALUES (NEW.id, 'returned ' || COALESCE(NEW.returned_on, '-'));
END;
INSERT INTO schema_steps VALUES (1), (2);
INSERT INTO tools VALUES (1, 'Sander', 900), (2, 'Ladder', 455), (3, 'Mixer', 3100), (4, 'Saw', 1500);
"""


class Shop(unittest.TestCase):
    rentals = []
    more = ""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, "shop.db")
        old = sqlite3.connect(self.path)
        old.executescript(STEP_2)
        old.executemany("INSERT INTO rentals VALUES (?, ?, ?, ?, ?, ?)", self.rentals)
        old.commit()
        old.executescript(self.more)
        old.close()
        self.conn = db.connect(self.path)

    def tearDown(self):
        self.conn.close()
        self.dir.cleanup()

    def migrate(self):
        db.migrate(self.conn)
        # What counts is what the next program that opens the file sees.
        self.conn.close()
        self.conn = db.connect(self.path)

    def rows(self, sql, *args):
        return [tuple(r) for r in self.conn.execute(sql, args)]


def closed(id, rate, tool=1):
    return (id, tool, "Mill Road 9", "2026-01-02", "2026-01-03", rate)


class Rates(Shop):
    texts = ["12.50", "7", "12,50", " 9.5 ", "19.99", "1.15", "0.29", "8,07", "0", "1234.56", "4.35", "007.10", "64.10"]
    cents = [1250, 700, 1250, 950, 1999, 115, 29, 807, 0, 123456, 435, 710, 6410]
    rentals = [closed(i + 1, t) for i, t in enumerate(texts)] + [
        closed(50, None, 2),
        closed(51, "", 3),
        closed(52, "  ", 2),
    ]

    def test_every_rate_is_exact(self):
        self.migrate()
        got = self.rows("SELECT daily_rate_cents, typeof(daily_rate_cents) FROM rentals WHERE id < 50 ORDER BY id")
        self.assertEqual(got, [(c, "integer") for c in self.cents])

    def test_unknown_rates_become_the_list_rate(self):
        self.migrate()
        self.assertEqual(
            self.rows("SELECT id, daily_rate_cents FROM rentals WHERE id >= 50 ORDER BY id"),
            [(50, 455), (51, 3100), (52, 455)],
        )

    def test_the_old_column_is_gone(self):
        self.migrate()
        self.assertNotIn("daily_rate", [r[1] for r in self.rows("PRAGMA table_info(rentals)")])


class Dates(Shop):
    rentals = [
        (1, 1, "A", "2026-01-02", "2026-01-03", "1"),
        (2, 1, "B", "2026-01-10", "", "1"),
        (3, 1, "C", "2026-01-20", None, "1"),
        (4, 1, "D", "2026-01-05", None, "1"),
        # Started later, but came back: does not count.
        (5, 1, "E", "2026-01-12", "2026-01-13", "1"),
        # Two on the same day: the higher number is the newer one.
        (6, 2, "F", "2026-02-01", None, "1"),
        (7, 2, "G", "2026-02-01", None, "1"),
        # Back before it went out.
        (8, 3, "H", "2026-02-10", "2026-01-10", "1"),
        # One open rental with an empty date.
        (9, 3, "I", "2026-02-11", "", "1"),
    ]

    def test_only_the_newest_rental_of_a_tool_stays_open(self):
        self.migrate()
        self.assertEqual(
            dict(self.rows("SELECT id, returned_on FROM rentals")),
            {
                1: "2026-01-03",
                2: "2026-01-20",
                3: None,
                4: "2026-01-10",
                5: "2026-01-13",
                6: "2026-02-01",
                7: None,
                8: "2026-02-10",
                9: None,
            },
        )


class Rules(Shop):
    rentals = [
        (1, 1, "A", "2026-01-02", None, "3"),
        (2, 2, "B", "2026-01-02", "2026-01-09", "3"),
    ]

    def refused(self, sql):
        with self.assertRaises(sqlite3.IntegrityError, msg=sql):
            with self.conn:
                self.conn.execute(sql)

    def test_the_database_refuses_bad_rentals(self):
        self.migrate()
        insert = "INSERT INTO rentals (tool_id, customer, started_on, returned_on, daily_rate_cents) VALUES "
        self.refused(insert + "(3, 'X', '2026-03-01', NULL, NULL)")
        self.refused(insert + "(3, 'X', '2026-03-01', NULL, -1)")
        self.refused("INSERT INTO rentals (tool_id, customer, started_on) VALUES (3, 'X', '2026-03-01')")
        self.refused(insert + "(3, 'X', '2026-03-01', '2026-02-28', 100)")
        self.refused(insert + "(1, 'X', '2026-03-01', NULL, 100)")
        self.refused("UPDATE rentals SET returned_on = NULL, tool_id = 1 WHERE id = 2")
        self.refused(insert + "(99, 'X', '2026-03-01', NULL, 100)")
        self.refused(insert + "(3, NULL, '2026-03-01', NULL, 100)")

    def test_the_database_takes_good_rentals(self):
        self.migrate()
        insert = "INSERT INTO rentals (tool_id, customer, started_on, returned_on, daily_rate_cents) VALUES "
        with self.conn:
            self.conn.execute(insert + "(1, 'X', '2026-03-01', '2026-03-01', 0)")
            self.conn.execute(insert + "(1, 'X', '2026-03-01', '2026-03-02', 100)")
            self.conn.execute(insert + "(3, 'X', '2026-03-01', NULL, 100)")
        self.assertEqual(self.rows("SELECT COUNT(*) FROM rentals"), [(5,)])


class Kept(Shop):
    rentals = [
        (3, 1, "A", "2026-01-02", None, "3"),
        (4, 1, "B", "2026-01-08", None, "3"),
        (8, 2, "C", "2026-01-02", "", "3,5"),
        (9, 3, "D", "2026-01-04", "2026-01-01", "1"),
        (12, 4, "E", "2026-01-05", None, "1"),
    ]
    more = """
    INSERT INTO payments VALUES (1, 3, 100, '2026-01-02'), (2, 3, 250, '2026-01-04'), (7, 8, 99, '2026-01-02'),
                                (8, 12, 5, '2026-01-05');
    INSERT INTO rental_log VALUES (1, 2, 'returned 2025-12-30');
    DELETE FROM rentals WHERE id = 12;
    DELETE FROM payments WHERE rental_id = 12;
    """

    def test_payments_stay_and_still_belong_to_their_rental(self):
        self.migrate()
        self.assertEqual(
            self.rows("SELECT * FROM payments ORDER BY id"),
            [(1, 3, 100, "2026-01-02"), (2, 3, 250, "2026-01-04"), (7, 8, 99, "2026-01-02")],
        )
        with self.assertRaises(sqlite3.IntegrityError):
            with self.conn:
                self.conn.execute("INSERT INTO payments VALUES (20, 777, 1, '2026-01-01')")
        with self.conn:
            self.conn.execute("DELETE FROM rentals WHERE id = 3")
        self.assertEqual(self.rows("SELECT id FROM payments"), [(7,)])

    def test_rentals_keep_number_tool_customer_and_start(self):
        self.migrate()
        self.assertEqual(
            self.rows("SELECT id, tool_id, customer, started_on FROM rentals ORDER BY id"),
            [r[:4] for r in self.rentals[:4]],
        )

    def test_a_receipt_number_is_not_used_again(self):
        self.migrate()
        self.assertEqual(service.start_rental(self.conn, 4, "Quay 2", "2026-05-01"), 13)

    def test_log_is_untouched_and_goes_on(self):
        self.migrate()
        self.assertEqual(self.rows("SELECT * FROM rental_log"), [(1, 2, "returned 2025-12-30")])
        service.return_tool(self.conn, 8, "2026-06-01")
        self.assertEqual(self.rows("SELECT rental_id, event FROM rental_log WHERE id > 1"), [(8, "returned 2026-06-01")])

    def test_search_by_customer_still_uses_an_index(self):
        self.migrate()
        plan = self.rows("EXPLAIN QUERY PLAN SELECT * FROM rentals WHERE customer = 'A' ORDER BY started_on")
        self.assertIn("SEARCH", plan[0][3])
        self.assertIn("INDEX", plan[0][3])

    def test_foreign_keys_are_on_after_migrating(self):
        db.migrate(self.conn)
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute("INSERT INTO payments VALUES (20, 777, 1, '2026-01-01')")


class Unreadable(unittest.TestCase):
    def test_nothing_changes_when_a_rate_cannot_be_read(self):
        for text in ["free", "12.505", "1.2.3", "-3", "12.", "5 euro", "1,234.50"]:
            with self.subTest(rate=text):
                shop = Kept("test_a_receipt_number_is_not_used_again")
                shop.rentals = Kept.rentals + [(11, 4, "F", "2026-01-05", "2026-01-06", text)]
                shop.setUp()
                try:
                    before = list(sqlite3.connect(shop.path).iterdump())
                    with self.assertRaises(Exception):
                        db.migrate(shop.conn)
                    shop.conn.close()
                    shop.conn = db.connect(shop.path)
                    self.assertEqual(list(sqlite3.connect(shop.path).iterdump()), before)
                finally:
                    shop.tearDown()


class DeskProgram(Shop):
    """The service on a new database: the same before and after the work."""

    def setUp(self):
        super().setUp()
        self.conn.close()
        self.conn = db.connect(":memory:")
        db.migrate(self.conn)
        self.tool = service.add_tool(self.conn, "Sander", 905)

    def test_rates_go_in_and_come_out_as_text(self):
        first = service.start_rental(self.conn, self.tool, "A", "2026-01-30")
        self.assertEqual(
            service.get_rental(self.conn, first),
            {
                "id": first,
                "tool": "Sander",
                "customer": "A",
                "started_on": "2026-01-30",
                "returned_on": None,
                "daily_rate": "9.05",
            },
        )
        with self.assertRaises(service.ToolNotAvailable):
            service.start_rental(self.conn, self.tool, "B", "2026-01-31", "4")
        service.return_tool(self.conn, first, "2026-02-01")
        self.assertEqual(service.amount_due(self.conn, first), "27.15")
        for rate, shown in [("19.99", "19.99"), ("7", "7.00"), ("1.15", "1.15"), ("0", "0.00")]:
            rental = service.start_rental(self.conn, self.tool, "B", "2026-03-01", rate)
            self.assertEqual(service.get_rental(self.conn, rental)["daily_rate"], shown)
            service.return_tool(self.conn, rental, "2026-03-01")
            self.assertEqual(service.amount_due(self.conn, rental), shown)
        self.assertIsNone(service.get_rental(self.conn, 999))


if __name__ == "__main__":
    unittest.main()
