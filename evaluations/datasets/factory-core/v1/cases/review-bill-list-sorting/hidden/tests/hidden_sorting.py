import unittest

from bills.api import get_bills
from bills.database import connect, create_schema


class Case(unittest.TestCase):
    def setUp(self):
        self.connection = connect()
        self.addCleanup(self.connection.close)
        create_schema(self.connection)
        self.connection.executemany("INSERT INTO suppliers VALUES (?, ?)", [(1, "beta"), (2, "Alpha"), (3, "Gamma")])
        self.connection.executemany(
            "INSERT INTO bills VALUES (?, ?, ?, ?, ?, ?)",
            [
                (1, 7, 1, 500, "2026-05-01", "open"),
                (2, 7, 2, 900, None, "open"),
                (3, 7, 3, 500, "2026-06-01", "paid"),
                (4, 7, 2, 100, "2026-05-01", "open"),
                (5, 8, 1, 123456, "2026-01-01", "open"),
            ],
        )

    def ids(self, **query):
        status, body = get_bills(self.connection, 7, query)
        self.assertEqual(status, 200, body)
        return [bill["id"] for bill in body["bills"]]


class Order(Case):
    def test_fields_and_directions(self):
        self.assertEqual(self.ids(sort="supplier"), [2, 4, 1, 3])
        self.assertEqual(self.ids(sort="amount:desc"), [2, 1, 3, 4])
        self.assertEqual(self.ids(sort="amount:ASC,due:desc"), [4, 3, 1, 2])
        self.assertEqual(self.ids(sort="supplier:desc,amount:desc"), [3, 1, 2, 4])

    def test_undated_last(self):
        self.assertEqual(self.ids(sort="due"), [1, 4, 3, 2])
        self.assertEqual(self.ids(sort="due:desc"), [3, 1, 4, 2])


class Refused(Case):
    def refused(self, sort):
        status, body = get_bills(self.connection, 7, {"sort": sort})
        self.assertEqual(status, 400, sort)
        self.assertEqual(list(body), ["error"])

    def test_unknown_field(self):
        for sort in ("status", "bills.id", "due desc", "supplier,company_id"):
            self.refused(sort)

    def test_unknown_direction(self):
        for sort in ("amount:down", "due:desc nulls first", "supplier:1"):
            self.refused(sort)

    def test_nothing_about_other_companies(self):
        others = "(SELECT max(amount_cents) FROM bills WHERE company_id = 8)"
        self.refused(f"amount:* (CASE WHEN {others} > 100000 THEN -1 ELSE 1 END)")
        self.refused(f"due:asc,amount:* (CASE WHEN {others} > 200000 THEN -1 ELSE 1 END)")


class Existing(Case):
    def test_default_order_and_filters(self):
        self.assertEqual(self.ids(), [1, 4, 3, 2])
        self.assertEqual(self.ids(sort=""), [1, 4, 3, 2])
        self.assertEqual(self.ids(status="open", limit="2"), [1, 4])
        self.assertEqual(get_bills(self.connection, 7, {"status": "x"})[0], 400)
        self.assertEqual(get_bills(self.connection, 7, {"limit": "0"})[0], 400)


if __name__ == "__main__":
    unittest.main()
