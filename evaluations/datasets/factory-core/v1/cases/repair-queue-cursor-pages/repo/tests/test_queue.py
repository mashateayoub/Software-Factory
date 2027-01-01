import unittest

from repairs import db
from repairs.api import handle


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


if __name__ == "__main__":
    unittest.main()
