import unittest

from boards.access import AccessControl
from boards.cache import TimedCache
from boards.members import MemberStore


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class CountingStore(MemberStore):
    reads = 0

    def role(self, workspace_id, user_id):
        self.reads += 1
        return super().role(workspace_id, user_id)


class RoleCacheTest(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.members = CountingStore()
        self.addCleanup(self.members.close)
        self.members.set_role("studio", "emil", "editor")
        self.access = AccessControl(self.members, clock=self.clock)

    def test_reads_a_role_once_a_minute(self):
        for action, allowed in (("view", True), ("edit", True), ("manage", False)):
            self.assertEqual(self.access.allows("studio", "emil", action), allowed)
        self.assertEqual(self.members.reads, 1)
        self.clock.now += 59.9
        self.access.allows("studio", "emil", "view")
        self.assertEqual(self.members.reads, 1)
        self.clock.now += 0.1
        self.access.allows("studio", "emil", "view")
        self.assertEqual(self.members.reads, 2)

    def test_keeps_the_roles_in_different_workspaces_apart(self):
        self.members.set_role("client", "emil", "viewer")
        self.assertTrue(self.access.allows("studio", "emil", "edit"))
        self.assertFalse(self.access.allows("client", "emil", "edit"))
        self.assertFalse(self.access.allows("other", "emil", "view"))
        self.assertTrue(self.access.allows("studio", "emil", "edit"))
        self.assertEqual(self.members.reads, 3)

    def test_remembers_that_somebody_is_not_a_member(self):
        self.assertFalse(self.access.allows("studio", "nils", "view"))
        self.assertFalse(self.access.allows("studio", "nils", "edit"))
        self.assertEqual(self.members.reads, 1)

    def test_changes_count_at_once(self):
        self.assertFalse(self.access.allows("studio", "nils", "view"))
        self.access.set_role("studio", "nils", "editor")
        self.assertTrue(self.access.allows("studio", "nils", "edit"))
        self.access.set_role("studio", "nils", "viewer")
        self.assertFalse(self.access.allows("studio", "nils", "edit"))
        self.access.remove_member("studio", "nils")
        self.assertFalse(self.access.allows("studio", "nils", "view"))

    def test_changes_from_elsewhere_count_after_a_minute(self):
        self.assertTrue(self.access.allows("studio", "emil", "edit"))
        self.members.set_role("studio", "emil", "viewer")
        self.clock.now += 60
        self.assertFalse(self.access.allows("studio", "emil", "edit"))


class TimedCacheTest(unittest.TestCase):
    def test_drops_the_oldest_entry_when_full(self):
        cache = TimedCache(60, 2, Clock())
        for key in "abc":
            cache.get(key, lambda: key.upper())
        self.assertEqual(len(cache), 2)
        self.assertEqual(cache.get("c", lambda: "new"), "C")
        self.assertEqual(cache.get("a", lambda: "new"), "new")

    def test_keeps_nothing_when_loading_fails(self):
        cache = TimedCache(60, 2, Clock())
        with self.assertRaises(ZeroDivisionError):
            cache.get("a", lambda: 1 / 0)
        self.assertEqual(cache.get("a", lambda: "A"), "A")


if __name__ == "__main__":
    unittest.main()
