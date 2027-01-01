import sqlite3
import unittest
from pathlib import Path

from library.notices import overdue_notices

SCHEMA = (Path(__file__).resolve().parent.parent / "schema.sql").read_text()


def database():
    conn = sqlite3.connect(":memory:")
    conn.executescript(SCHEMA)
    conn.executemany("INSERT INTO members VALUES (?, ?, ?)", [(1, "Noor", "noor@example.com"), (2, "Ana", None)])
    conn.executemany(
        "INSERT INTO loans VALUES (?, ?, ?, ?, ?)",
        [(1, 1, "Atlas", "2026-02-01", None), (2, 2, "Birds", "2026-01-10", None), (3, 1, "Clay", "2026-01-05", None)],
    )
    return conn


class Notices(unittest.TestCase):
    def test_all_members_by_name(self):
        notices = overdue_notices(database(), "2026-03-01")
        self.assertEqual([n["name"] for n in notices], ["Ana", "Noor"])
        self.assertEqual([loan["title"] for loan in notices[1]["loans"]], ["Clay", "Atlas"])

    def test_only_the_ones_asked_for(self):
        self.assertEqual([n["member_id"] for n in overdue_notices(database(), "2026-03-01", [1, 9])], [1])

    def test_in_the_order_of_the_ids(self):
        notices = overdue_notices(database(), "2026-03-01", iter([2, 1, 2]))
        self.assertEqual([n["member_id"] for n in notices], [2, 1, 2])


if __name__ == "__main__":
    unittest.main()
