import unittest

from stockroom.model import StockError
from stockroom.service import Stockroom
from stockroom.storage import Storage


class ServiceTest(unittest.TestCase):
    def setUp(self):
        self.storage = Storage(":memory:")
        self.addCleanup(self.storage.close)
        self.room = Stockroom(self.storage)

    def test_issue_takes_the_oldest_lots_first(self):
        self.room.receive("GAUZE-10", 10, "2026-03-05")
        self.room.receive("GAUZE-10", 10, "2026-03-01")
        taken = self.room.issue("GAUZE-10", 12, "2026-03-09")
        self.assertEqual([(m.lot_id, m.quantity) for m in taken], [(2, 10), (1, 2)])
        self.assertEqual(self.room.on_hand("GAUZE-10"), 8)

    def test_issue_takes_nothing_when_there_is_not_enough(self):
        self.room.receive("GAUZE-10", 10, "2026-03-05")
        with self.assertRaises(StockError):
            self.room.issue("GAUZE-10", 11, "2026-03-09")
        self.assertEqual(self.room.on_hand("GAUZE-10"), 10)
        self.assertEqual(self.room.history("GAUZE-10"), [])

    def test_split_moves_a_part_into_a_new_lot(self):
        self.room.receive("GAUZE-10", 10, "2026-03-05")
        self.assertEqual(self.room.split(1, 4).quantity, 4)
        self.assertEqual([lot.quantity for lot in self.room.lots()], [6, 4])


if __name__ == "__main__":
    unittest.main()
