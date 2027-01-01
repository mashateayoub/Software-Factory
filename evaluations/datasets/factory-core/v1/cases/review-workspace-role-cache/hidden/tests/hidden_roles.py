import unittest

from boards.access import AccessControl, Forbidden
from boards.members import MemberStore
from boards.service import BoardService


class Clock:
    now = 50.0

    def __call__(self):
        return self.now


class CountingStore(MemberStore):
    reads = 0

    def role(self, workspace_id, user_id):
        self.reads += 1
        return super().role(workspace_id, user_id)


class Case(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.members = CountingStore()
        self.addCleanup(self.members.close)
        self.members.set_role("home", "kai", "owner")
        self.members.set_role("client", "kai", "viewer")
        self.members.set_role("client", "lou", "owner")
        self.access = AccessControl(self.members, clock=self.clock)

    def may(self, workspace, user):
        return [action for action in ("view", "edit", "manage") if self.access.allows(workspace, user, action)]


class Reads(Case):
    def test_one_read_a_minute(self):
        for _ in range(5):
            self.assertEqual(self.may("home", "kai"), ["view", "edit", "manage"])
        self.assertEqual(self.members.reads, 1)
        self.clock.now += 61
        self.may("home", "kai")
        self.assertEqual(self.members.reads, 2)


class Roles(Case):
    def test_each_workspace_has_its_own_role(self):
        everything = ["view", "edit", "manage"]
        self.assertEqual(self.may("home", "kai"), everything)
        self.assertEqual(self.may("client", "kai"), ["view"])
        self.assertEqual(self.may("stranger", "kai"), [])
        self.assertEqual(self.may("client", "lou"), everything)
        self.assertEqual(self.may("home", "lou"), [])
        self.assertEqual(self.may("home", "kai"), everything)

    def test_the_owner_of_one_workspace_cannot_take_over_another(self):
        boards = BoardService(self.access)
        boards.add_card("kai", "home", "plan", "mine")
        with self.assertRaises(Forbidden):
            boards.set_role("kai", "client", "kai", "owner")


class Changes(Case):
    def test_count_at_once(self):
        self.assertEqual(self.may("client", "mo"), [])
        self.access.set_role("client", "mo", "editor")
        self.assertEqual(self.may("client", "mo"), ["view", "edit"])
        self.access.set_role("client", "mo", "viewer")
        self.assertEqual(self.may("client", "mo"), ["view"])
        self.access.remove_member("client", "mo")
        self.assertEqual(self.may("client", "mo"), [])

    def test_from_another_process_count_after_a_minute(self):
        self.assertEqual(self.may("client", "lou"), ["view", "edit", "manage"])
        self.members.remove("client", "lou")
        self.clock.now += 60
        self.assertEqual(self.may("client", "lou"), [])


if __name__ == "__main__":
    unittest.main()
