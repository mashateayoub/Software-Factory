import sqlite3
import unittest

from rentals import db


def shop_at_step_2():
    conn = db.connect(":memory:")
    for name in ("001_initial.sql", "002_payments_and_log.sql"):
        conn.executescript((db.MIGRATIONS / name).read_text(encoding="utf-8"))
    conn.executescript(
        """
        CREATE TABLE schema_steps (step INTEGER PRIMARY KEY);
        INSERT INTO schema_steps VALUES (1), (2);
        INSERT INTO tools VALUES (1, 'Sander', 900);
        """
    )
    return conn


class RatesInCentsTest(unittest.TestCase):
    def test_keeps_rentals_and_payments(self):
        conn = shop_at_step_2()
        conn.executescript(
            """
            INSERT INTO rentals VALUES (4, 1, 'Mill Road 9', '2026-01-02', '2026-01-03', '19,99'),
                                       (5, 1, 'Mill Road 9', '2026-01-05', '', ''),
                                       (6, 1, 'Quay 2', '2026-01-09', NULL, '7');
            INSERT INTO payments VALUES (1, 4, 500, '2026-01-02');
            """
        )
        self.assertEqual(db.migrate(conn), [3])
        rows = [tuple(r) for r in conn.execute("SELECT id, returned_on, daily_rate_cents FROM rentals ORDER BY id")]
        self.assertEqual(rows, [(4, "2026-01-03", 1999), (5, "2026-01-09", 900), (6, None, 700)])
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM payments").fetchone()[0], 1)
        self.assertEqual(conn.execute("PRAGMA foreign_keys").fetchone()[0], 1)

    def test_stops_at_a_rate_it_cannot_read(self):
        conn = shop_at_step_2()
        conn.execute("INSERT INTO rentals VALUES (4, 1, 'Quay 2', '2026-01-02', NULL, 'free')")
        conn.commit()
        with self.assertRaises(sqlite3.Error):
            db.migrate(conn)
        self.assertEqual(conn.execute("SELECT daily_rate FROM rentals").fetchone()[0], "free")


if __name__ == "__main__":
    unittest.main()
