import unittest

from rentals import db, service


class ServiceTest(unittest.TestCase):
    def setUp(self):
        self.conn = db.connect(":memory:")
        db.migrate(self.conn)
        self.drill = service.add_tool(self.conn, "Hammer drill", 1250)

    def tearDown(self):
        self.conn.close()

    def test_uses_the_list_rate(self):
        rental = service.start_rental(self.conn, self.drill, "Orchard Lane 4", "2026-03-02")
        self.assertEqual(service.get_rental(self.conn, rental)["daily_rate"], "12.50")

    def test_a_tool_that_is_out_cannot_be_rented(self):
        service.start_rental(self.conn, self.drill, "Orchard Lane 4", "2026-03-02")
        with self.assertRaises(service.ToolNotAvailable):
            service.start_rental(self.conn, self.drill, "Mill Road 9", "2026-03-03")

    def test_amount_due(self):
        rental = service.start_rental(self.conn, self.drill, "Mill Road 9", "2026-03-02", "10.10")
        service.return_tool(self.conn, rental, "2026-03-04")
        self.conn.execute(
            "INSERT INTO payments (rental_id, amount_cents, paid_on) VALUES (?, 2000, '2026-03-02')", (rental,)
        )
        self.assertEqual(service.amount_due(self.conn, rental), "10.30")

    def test_migrating_twice_changes_nothing(self):
        self.assertEqual(db.migrate(self.conn), [])


if __name__ == "__main__":
    unittest.main()
