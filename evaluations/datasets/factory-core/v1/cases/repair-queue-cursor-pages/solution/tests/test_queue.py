import unittest

from repairs import db
from repairs.api import handle
from repairs.plan import big_queue, measure
from repairs.queue import queue_page


class QueueTest(unittest.TestCase):
    def setUp(self):
        self.conn = db.connect(":memory:")
        db.migrate(self.conn)
        self.conn.execute("INSERT INTO tenants (id, name) VALUES (1, 'Flat 12')")
        self.conn.executemany(
            "INSERT INTO requests (id, team_id, tenant_id, title, state, urgency, due_on) VALUES (?, 7, ?, ?, ?, ?, ?)",
            [
                (1, 1, "Dripping tap", "new", 1, None),
                (2, 1, "No heating", "planned", 3, "2026-05-02"),
                (3, None, "Light on the stairs", "new", 1, "2026-05-20"),
                (4, 1, "Old lock", "done", 3, "2026-04-01"),
            ],
        )

    def tearDown(self):
        self.conn.close()

    def test_order_and_fields(self):
        status, body = handle(self.conn, "/teams/7/queue")
        self.assertEqual(status, 200)
        self.assertEqual([r["id"] for r in body["requests"]], [2, 3, 1])
        self.assertEqual(
            body["requests"][1],
            {
                "id": 3,
                "title": "Light on the stairs",
                "state": "new",
                "urgency": 1,
                "due_on": "2026-05-20",
                "tenant": None,
            },
        )

    def test_size_is_checked(self):
        self.assertEqual(handle(self.conn, "/teams/7/queue?size=0")[0], 400)
        self.assertEqual(handle(self.conn, "/teams/7/queue?size=101")[0], 400)

    def test_other_addresses(self):
        self.assertEqual(handle(self.conn, "/teams/7")[0], 404)

    def test_pages_go_on_after_the_last_request_changed(self):
        first = handle(self.conn, "/teams/7/queue?size=1")[1]
        self.conn.execute("UPDATE requests SET state = 'done' WHERE id = 2")
        second = handle(self.conn, f"/teams/7/queue?size=1&after={first['next']}")[1]
        third = handle(self.conn, f"/teams/7/queue?size=1&after={second['next']}")[1]
        self.assertEqual([p["requests"][0]["id"] for p in (first, second, third)], [2, 3, 1])
        self.assertIsNone(third["next"])

    def test_bad_queries(self):
        for query in ("after=nonsense", "page=2"):
            self.assertEqual(handle(self.conn, f"/teams/7/queue?{query}")[0], 400)

    def test_every_page_is_cheap(self):
        big_queue_conn = db.connect(":memory:")
        db.migrate(big_queue_conn)
        big_queue(big_queue_conn, finished=5000, waiting=1000)
        after = None
        while True:
            page, plan, steps = measure(big_queue_conn, lambda: queue_page(big_queue_conn, 1, after=after))
            self.assertFalse([line for line in plan if "SCAN" in line])
            self.assertLess(steps, 5000)
            after = page["next"]
            if after is None:
                break


if __name__ == "__main__":
    unittest.main()
