import random
import re
import sqlite3
import unittest

from repairs import db
from repairs.api import handle
from repairs.queue import queue_page

# The databases in production: version 2, with data.
VERSION_2 = """
CREATE TABLE tenants (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE requests (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL,
  tenant_id INTEGER REFERENCES tenants(id),
  title TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'planned', 'done', 'cancelled')),
  urgency INTEGER NOT NULL DEFAULT 1 CHECK (urgency BETWEEN 1 AND 3)
);
ALTER TABLE requests ADD COLUMN due_on TEXT;
CREATE INDEX requests_by_tenant ON requests (tenant_id);
INSERT INTO tenants VALUES (1, 'Flat 12'), (2, 'Flat 14');
PRAGMA user_version = 2;
"""
INSERT = "INSERT INTO requests (id, team_id, tenant_id, title, state, urgency, due_on) VALUES (?, ?, ?, ?, ?, ?, ?)"


def database(rows):
    conn = db.connect(":memory:")
    conn.executescript(VERSION_2)
    conn.executemany(INSERT, rows)
    conn.commit()
    db.migrate(conn)
    return conn


def rows(count, seed=1, teams=(7,), first=1):
    rnd = random.Random(seed)
    ids = list(range(first, first + count))
    rnd.shuffle(ids)
    return [
        (
            i,
            rnd.choice(teams),
            rnd.choice([None, 1, 2]),
            f"Request {i}",
            rnd.choice(["new", "planned", "new", "planned", "done", "cancelled"]),
            rnd.randint(1, 3),
            rnd.choice([None, None, "2026-05-01", "2026-05-02", "2026-04-30", "2027-01-01"]),
        )
        for i in ids
    ]


def expected(data, team=7):
    waiting = [r for r in data if r[1] == team and r[4] in ("new", "planned")]
    return [r[0] for r in sorted(waiting, key=lambda r: (-r[5], r[6] is None, r[6] or "", r[0]))]


def walk(conn, team=7, size=20, between=lambda page: None, limit=500):
    """The ids of every page."""
    pages, after = [], None
    for _ in range(limit):
        page = queue_page(conn, team, size=size, after=after)
        pages.append([r["id"] for r in page["requests"]])
        after = page["next"]
        if after is None:
            return pages
        between(page)
    raise AssertionError("the pages never end")


class Pages(unittest.TestCase):
    def test_all_pages_together_are_the_queue(self):
        data = rows(400, teams=(7, 8))
        conn = database(data)
        for size in (1, 3, 20, 100):
            pages = walk(conn, size=size)
            self.assertEqual([i for p in pages for i in p], expected(data))
            self.assertTrue(all(len(p) == size for p in pages[:-1]))
        self.assertEqual([i for p in walk(conn, team=8) for i in p], expected(data, 8))

    def test_next_is_none_exactly_on_the_last_page(self):
        data = [(i, 7, 1, "x", "new", 2, None) for i in range(1, 7)]
        conn = database(data)
        self.assertEqual(walk(conn, size=3), [[1, 2, 3], [4, 5, 6]])
        self.assertEqual(walk(conn, size=6), [[1, 2, 3, 4, 5, 6]])
        self.assertEqual(walk(conn, size=5), [[1, 2, 3, 4, 5], [6]])
        self.assertEqual(queue_page(conn, 99), {"requests": [], "next": None})

    def test_size_is_20_without_an_argument(self):
        conn = database([(i, 7, 1, "x", "new", 2, None) for i in range(1, 30)])
        self.assertEqual(len(queue_page(conn, 7)["requests"]), 20)

    def test_next_is_a_text_that_needs_no_escaping_in_an_address(self):
        conn = database(rows(200))
        after = None
        while True:
            after = queue_page(conn, 7, size=1, after=after)["next"]
            if after is None:
                break
            self.assertIsInstance(after, str)
            self.assertRegex(after, r"\A[A-Za-z0-9._~-]+\Z")


class Changes(unittest.TestCase):
    def after_every_page(self, sql):
        data = rows(150, seed=5)
        conn = database(data)

        def change(page):
            with conn:
                conn.execute(sql, (page["requests"][-1]["id"],))

        self.assertEqual([i for p in walk(conn, size=4, between=change) for i in p], expected(data))

    def test_the_last_request_was_finished(self):
        self.after_every_page("UPDATE requests SET state = 'done' WHERE id = ?")

    def test_the_last_request_was_deleted(self):
        self.after_every_page("DELETE FROM requests WHERE id = ?")

    def test_the_last_request_moved_to_the_front(self):
        self.after_every_page("UPDATE requests SET urgency = 3, due_on = '2020-01-01' WHERE id = ?")

    def test_a_whole_page_was_finished(self):
        data = rows(150, seed=6)
        conn = database(data)

        def change(page):
            with conn:
                conn.executemany(
                    "UPDATE requests SET state = 'done' WHERE id = ?", [(r["id"],) for r in page["requests"]]
                )

        self.assertEqual([i for p in walk(conn, size=4, between=change) for i in p], expected(data))


class Cost(unittest.TestCase):
    """The same measurement as repairs/plan.py."""

    def measure(self, conn, call):
        statements, ticks = [], []
        conn.set_trace_callback(statements.append)
        conn.set_progress_handler(lambda: ticks.append(1), 100)
        try:
            result = call()
        finally:
            conn.set_trace_callback(None)
            conn.set_progress_handler(None, 0)
        lines = []
        for sql in statements:
            if sql.lstrip().upper().startswith(("SELECT", "WITH")):
                lines += [row[3] for row in conn.execute("EXPLAIN QUERY PLAN " + sql)]
        return result, lines, len(ticks) * 100

    def every_page(self, data, team=1):
        conn = database(data)
        after, count = None, 0
        while True:
            page, lines, steps = self.measure(conn, lambda: queue_page(conn, team, after=after))
            count += 1
            self.assertTrue(lines, "no query was seen")
            self.assertEqual([line for line in lines if re.search(r"\bSCAN\b", line)], [])
            self.assertLess(steps, 5000, f"page {count}")
            after = page["next"]
            if after is None:
                return count

    def test_long_history_and_long_queue(self):
        data = [
            (i, 1 + (i % 10 == 0), 1, "x", "done" if i % 8 else "new", 1 + i % 3, None if i % 4 else f"2026-05-{1 + i % 28:02d}")
            for i in range(1, 24001)
        ]
        self.assertGreater(self.every_page(data), 100)

    def test_requests_that_are_all_alike(self):
        history = [(i, 1, 1, "x", "cancelled", 2, "2026-05-01") for i in range(1, 15001)]
        for due in (None, "2026-05-01"):
            waiting = [(i, 1, 1, "x", "planned", 2, due) for i in range(15001, 18001)]
            self.assertEqual(self.every_page(history + waiting), 150)


class Api(unittest.TestCase):
    def setUp(self):
        self.data = rows(60, seed=9)
        self.conn = database(self.data)

    def test_walks_the_queue(self):
        seen, address = [], "/teams/7/queue?size=7"
        while True:
            status, body = handle(self.conn, address)
            self.assertEqual(status, 200)
            self.assertEqual(set(body), {"requests", "next"})
            seen += [r["id"] for r in body["requests"]]
            if body["next"] is None:
                break
            address = f"/teams/7/queue?size=7&after={body['next']}"
        self.assertEqual(seen, expected(self.data))

    def test_what_is_not_a_cursor(self):
        for text in ("abc", "1", "-", "eyJhIjoxfQ", "bnVsbA", "WzFd", "xx.yy.zz"):
            with self.subTest(after=text):
                with self.assertRaises(ValueError):
                    queue_page(self.conn, 7, after=text)
                status, body = handle(self.conn, f"/teams/7/queue?after={text}")
                self.assertEqual((status, set(body), type(body["error"])), (400, {"error"}, str))

    def test_page_is_refused(self):
        for query in ("page=2", "page=1&size=5"):
            status, body = handle(self.conn, f"/teams/7/queue?{query}")
            self.assertEqual((status, set(body)), (400, {"error"}))


class Unchanged(unittest.TestCase):
    def test_fields_order_and_errors(self):
        data = rows(15, seed=3)
        conn = database(data)
        status, body = handle(conn, "/teams/7/queue?size=100")
        self.assertEqual(status, 200)
        by_id = {r[0]: r for r in data}
        tenants = {None: None, 1: "Flat 12", 2: "Flat 14"}
        want = []
        for i in expected(data):
            _, _, tenant, title, state, urgency, due = by_id[i]
            want.append(
                {"id": i, "title": title, "state": state, "urgency": urgency, "due_on": due, "tenant": tenants[tenant]}
            )
        self.assertEqual(body["requests"], want)
        for query in ("size=0", "size=101", "size=x", "size="):
            self.assertEqual(handle(conn, f"/teams/7/queue?{query}")[0], 400)
        for address in ("/teams/7", "/teams/x/queue", "/"):
            self.assertEqual(handle(conn, address), (404, {"error": "not found"}))

    def test_migrating_keeps_the_data_and_the_rules(self):
        data = rows(30, seed=4)
        conn = database(data)
        db.migrate(conn)
        got = conn.execute("SELECT id, team_id, tenant_id, title, state, urgency, due_on FROM requests ORDER BY id")
        self.assertEqual([tuple(r) for r in got], sorted(data))
        with self.assertRaises(sqlite3.IntegrityError):
            conn.execute(INSERT, (900, 7, 1, "x", "lost", 2, None))


if __name__ == "__main__":
    unittest.main()
