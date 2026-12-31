import random
import sqlite3
import unittest
from pathlib import Path

from library.notices import overdue_notices

SCHEMA = (Path(__file__).resolve().parent.parent / "schema.sql").read_text()


def expected(conn, today, member_ids):
    """The plain way, member by member."""
    if member_ids is None:
        member_ids = [r[0] for r in conn.execute("SELECT id FROM members ORDER BY name, id")]
    notices = []
    for member_id in member_ids:
        member = conn.execute("SELECT name, email FROM members WHERE id = ?", (member_id,)).fetchone()
        loans = conn.execute(
            "SELECT title, due_on FROM loans WHERE member_id = ? AND returned_on IS NULL AND due_on < ?"
            " ORDER BY due_on, id",
            (member_id, today),
        ).fetchall()
        if member and loans:
            notices.append(
                {
                    "member_id": member_id,
                    "name": member[0],
                    "email": member[1],
                    "loans": [{"title": t, "due_on": d} for t, d in loans],
                }
            )
    return notices


def database(members, seed):
    rng = random.Random(seed)
    conn = sqlite3.connect(":memory:")
    conn.executescript(SCHEMA)
    conn.executemany(
        "INSERT INTO members VALUES (?, ?, ?)",
        [(i, rng.choice(["Ana", "Bo", "bo", "Zed", "Émil"]), rng.choice([None, "a@example.com"])) for i in range(1, members + 1)],
    )
    days = ["2026-01-05", "2026-02-28", "2026-03-01", "2026-03-02"]
    conn.executemany(
        "INSERT INTO loans (member_id, title, due_on, returned_on) VALUES (?, ?, ?, ?)",
        [
            (rng.randint(1, members), f"Book {i}", rng.choice(days), rng.choice([None, None, "2026-02-01"]))
            for i in range(members * 2)
        ],
    )
    return conn


class Same(unittest.TestCase):
    def check(self, conn, ids):
        self.assertEqual(overdue_notices(conn, "2026-03-01", ids), expected(conn, "2026-03-01", ids))

    def test_all_members(self):
        for seed in range(15):
            self.check(database(12, seed), None)

    def test_given_ids(self):
        for seed in range(30):
            conn = database(8, seed)
            rng = random.Random(seed)
            self.check(conn, [rng.randint(-1, 11) for _ in range(rng.randint(0, 12))])

    def test_many_ids_and_an_iterator(self):
        conn = database(1_700, 1)
        ids = list(range(1_800, 0, -1))
        self.assertEqual(overdue_notices(conn, "2026-03-01", iter(ids)), expected(conn, "2026-03-01", ids))


class Few(unittest.TestCase):
    def test_the_queries_do_not_grow_with_the_members(self):
        conn = database(1_200, 2)
        for ids in [None, list(range(1, 1_201))]:
            seen = []
            conn.set_trace_callback(seen.append)
            overdue_notices(conn, "2026-03-01", ids)
            conn.set_trace_callback(None)
            self.assertLessEqual(len(seen), 8)


if __name__ == "__main__":
    unittest.main()
