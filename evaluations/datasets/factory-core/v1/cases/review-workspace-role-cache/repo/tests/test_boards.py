import unittest

from boards.access import AccessControl, Forbidden
from boards.members import MemberStore
from boards.service import BoardService


class BoardsTest(unittest.TestCase):
    def setUp(self):
        self.members = MemberStore()
        self.addCleanup(self.members.close)
        self.members.set_role("studio", "olga", "owner")
        self.members.set_role("studio", "emil", "editor")
        self.members.set_role("studio", "vera", "viewer")
        self.boards = BoardService(AccessControl(self.members))

    def test_editors_add_cards_and_viewers_read_them(self):
        self.boards.add_card("emil", "studio", "spring", "Order samples")
        self.assertEqual(self.boards.cards("vera", "studio", "spring"), ["Order samples"])
        with self.assertRaises(Forbidden):
            self.boards.add_card("vera", "studio", "spring", "Mine")

    def test_others_see_nothing(self):
        with self.assertRaises(Forbidden):
            self.boards.cards("nils", "studio", "spring")

    def test_owners_manage_members(self):
        self.boards.set_role("olga", "studio", "nils", "viewer")
        self.assertEqual(self.boards.cards("nils", "studio", "spring"), [])
        self.boards.remove_member("olga", "studio", "nils")
        with self.assertRaises(Forbidden):
            self.boards.cards("nils", "studio", "spring")
        with self.assertRaises(Forbidden):
            self.boards.set_role("emil", "studio", "emil", "owner")

    def test_unknown_roles_are_refused(self):
        with self.assertRaises(ValueError):
            self.boards.set_role("olga", "studio", "emil", "admin")


if __name__ == "__main__":
    unittest.main()
