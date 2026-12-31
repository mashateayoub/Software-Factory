import sqlite3
import unittest
from pathlib import Path

from purchasing.scorecard import scorecard

SCHEMA = Path(__file__).resolve().parent.parent / "purchasing" / "schema.sql"


class ScorecardTest(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.executescript(SCHEMA.read_text(encoding="utf-8"))
        self.conn.executescript(
            """
            INSERT INTO suppliers VALUES (1, 'Harbour Green Beans'), (2, 'Paper & Tin');
            INSERT INTO items VALUES ('BAG-1', 'Bag 1 kg', 12);
            INSERT INTO orders VALUES (1, 1, '2026-01-05T09:00:00', '2026-01-12', NULL),
                                      (2, 2, '2026-02-01T10:30:00', '2026-02-03', NULL);
            INSERT INTO order_lines VALUES (1, 1, 'RAW-7', 60, 710), (2, 2, 'BAG-1', 1000, 11);
            INSERT INTO deliveries VALUES (1, 1, '2026-01-11'), (2, 2, '2026-02-05');
            INSERT INTO claims VALUES (1, 1, 500, '2026-01-20'), (2, 2, 100, '2026-02-09');
            """
        )

    def tearDown(self):
        self.conn.close()

    def test_one_order_each(self):
        rows = scorecard(self.conn, "2026-01-01", "2026-03-31", "2026-04-10")
        self.assertEqual(
            [tuple(r.values()) for r in rows],
            [
                (1, "Harbour Green Beans", 1, 42600, 0, 500, 0, 100.0),
                (2, "Paper & Tin", 1, 11000, 0, 100, 1, 0.0),
            ],
        )


if __name__ == "__main__":
    unittest.main()
