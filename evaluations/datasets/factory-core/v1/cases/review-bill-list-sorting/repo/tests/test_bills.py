import unittest

from bills.api import get_bills
from bills.database import connect, create_schema

COMPANY = 1
OTHER_COMPANY = 2


class BillsCase(unittest.TestCase):
    def setUp(self):
        self.connection = connect()
        self.addCleanup(self.connection.close)
        create_schema(self.connection)
        self.connection.executemany(
            "INSERT INTO suppliers (id, name) VALUES (?, ?)",
            [(1, "Northside Paper"), (2, "acorn cleaning"), (3, "Brightwater Energy")],
        )
        self.connection.executemany(
            "INSERT INTO bills (id, company_id, supplier_id, amount_cents, due_date, status) VALUES (?, ?, ?, ?, ?, ?)",
            [
                (1, COMPANY, 1, 12000, "2026-04-30", "open"),
                (2, COMPANY, 2, 4500, None, "open"),
                (3, COMPANY, 3, 30000, "2026-03-31", "paid"),
                (4, COMPANY, 1, 4500, "2026-04-15", "open"),
                (5, OTHER_COMPANY, 1, 99900, "2026-01-31", "open"),
            ],
        )

    def ids(self, **query):
        status, body = get_bills(self.connection, COMPANY, query)
        self.assertEqual(status, 200, body)
        return [bill["id"] for bill in body["bills"]]


class ListTest(BillsCase):
    def test_due_first_and_undated_last(self):
        self.assertEqual(self.ids(), [3, 4, 1, 2])

    def test_only_the_bills_of_the_company(self):
        status, body = get_bills(self.connection, OTHER_COMPANY, {})
        self.assertEqual((status, [bill["id"] for bill in body["bills"]]), (200, [5]))

    def test_filters_by_status(self):
        self.assertEqual(self.ids(status="paid"), [3])

    def test_limits(self):
        self.assertEqual(self.ids(limit="2"), [3, 4])

    def test_refuses_wrong_values(self):
        for query in ({"status": "late"}, {"limit": "0"}, {"limit": "201"}, {"limit": "many"}):
            status, body = get_bills(self.connection, COMPANY, query)
            self.assertEqual(status, 400, query)
            self.assertIn("must be", body["error"])


if __name__ == "__main__":
    unittest.main()
