import unittest
from datetime import datetime, timedelta

from courses.fees import fee
from courses.waitlist import Course


class ProjectTest(unittest.TestCase):
    def test_the_code_still_follows_the_document(self):
        start = datetime(2026, 9, 1, 10, 0)
        course = Course(places=1, offer_lasts=timedelta(hours=2))
        self.assertEqual([course.join(p, start, member=p == "c") for p in "abc"], ["booked", "waiting", "waiting"])
        self.assertEqual(course.leave("a", start), "c")
        self.assertEqual(course.expire(start + timedelta(hours=2)), [])
        self.assertEqual(course.expire(start + timedelta(hours=3)), ["c"])
        course.accept("b", start + timedelta(hours=5))
        self.assertEqual((course.status("b"), course.status("c")), ("booked", None))

    def test_fees(self):
        self.assertEqual(fee(10000, member=True, sessions_missed=5), 4000)
