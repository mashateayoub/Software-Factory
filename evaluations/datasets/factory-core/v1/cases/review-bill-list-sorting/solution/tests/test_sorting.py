import unittest

from bills.api import get_bills

from .test_bills import COMPANY, BillsCase


class SortTest(BillsCase):
    def test_by_supplier_ignoring_case(self):
        self.assertEqual(self.ids(sort="supplier"), [2, 3, 1, 4])

    def test_by_amount_in_both_directions(self):
        self.assertEqual(self.ids(sort="amount:asc"), [2, 4, 1, 3])
        self.assertEqual(self.ids(sort="amount:DESC"), [3, 1, 2, 4])

    def test_undated_bills_stay_last(self):
        self.assertEqual(self.ids(sort="due"), [3, 4, 1, 2])
        self.assertEqual(self.ids(sort="due:desc"), [1, 4, 3, 2])

    def test_by_several_fields(self):
        self.assertEqual(self.ids(sort="amount, due:desc"), [4, 2, 1, 3])

    def test_empty_means_the_usual_order(self):
        self.assertEqual(self.ids(sort=""), self.ids())

    def test_together_with_the_other_parameters(self):
        self.assertEqual(self.ids(sort="amount:desc", status="open", limit="2"), [1, 2])

    def test_refuses_unknown_fields(self):
        for sort in ("company_id", "bills.id", "amount,", "amount;DROP TABLE bills"):
            status, body = get_bills(self.connection, COMPANY, {"sort": sort})
            self.assertEqual(status, 400, sort)
            self.assertIn("sort must use the fields", body["error"])

    def test_refuses_unknown_directions(self):
        for sort in ("amount:down", "due:* (SELECT 1)", "supplier:desc:desc"):
            status, body = get_bills(self.connection, COMPANY, {"sort": sort})
            self.assertEqual(status, 400, sort)
            self.assertIn("sort must use the directions", body["error"])


if __name__ == "__main__":
    unittest.main()
