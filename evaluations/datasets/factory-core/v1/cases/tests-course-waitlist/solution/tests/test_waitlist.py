import unittest
from datetime import datetime, timedelta

from courses.waitlist import Course

START = datetime(2026, 9, 1, 10, 0)
SECOND = timedelta(seconds=1)


def hours(n):
    return START + timedelta(hours=n)


def full_course(*waiting, places=1, members=(), **options):
    """A course whose places are booked by p1, p2, ... and with these people waiting."""
    course = Course(places=places, **options)
    for n in range(places):
        course.join(f"p{n + 1}", START)
    for person in waiting:
        course.join(person, START, member=person in members)
    return course


class PlacesTest(unittest.TestCase):
    def test_books_while_a_place_is_free(self):
        course = Course(places=2)
        self.assertEqual([course.join(p, START) for p in ("a", "b", "c")], ["booked", "booked", "waiting"])
        self.assertEqual([course.status(p) for p in ("a", "b", "c", "d")], ["booked", "booked", "waiting", None])

    def test_an_offered_place_is_not_free(self):
        course = full_course("a")
        course.leave("p1", START)
        self.assertEqual(course.join("b", START), "waiting")

    def test_order_of_the_line(self):
        course = full_course("x", "m1", "y", "m2", members=("m1", "m2"))
        order = [course.leave("p1", START)]
        while order[-1] is not None:
            order.append(course.leave(order[-1], START))
        self.assertEqual(order, ["m1", "m2", "x", "y", None])

    def test_a_person_is_on_the_course_only_once(self):
        course = full_course("offered", "waiting", "other", places=2)
        course.leave("p2", START)
        for person, status in (("p1", "booked"), ("offered", "offered"), ("waiting", "waiting")):
            with self.subTest(status), self.assertRaises(ValueError):
                course.join(person, START, member=True)
            self.assertEqual(course.status(person), status)
        self.assertEqual(course.leave("p1", START), "waiting")

    def test_who_comes_back_is_last_in_line(self):
        course = full_course("a", "b")
        course.leave("a", START)
        self.assertEqual(course.join("a", START), "waiting")
        self.assertEqual(course.leave("p1", START), "b")
        self.assertEqual(course.leave("b", START), "a")


class LeaveTest(unittest.TestCase):
    def test_a_booked_place_is_offered(self):
        course = full_course("a")
        self.assertEqual(course.leave("p1", START), "a")
        self.assertIsNone(course.status("p1"))
        self.assertEqual(course.status("a"), "offered")

    def test_an_offer_given_back_goes_to_the_next(self):
        course = full_course("a", "b")
        course.leave("p1", START)
        self.assertEqual(course.leave("a", START), "b")
        self.assertEqual((course.status("a"), course.status("b")), (None, "offered"))

    def test_leaving_the_line_changes_nothing_for_others(self):
        course = full_course("a", "b")
        self.assertIsNone(course.leave("a", START))
        self.assertEqual((course.status("a"), course.status("b")), (None, "waiting"))

    def test_nobody_waits(self):
        course = full_course()
        self.assertIsNone(course.leave("p1", START))
        self.assertEqual(course.join("a", START), "booked")

    def test_unknown_person(self):
        with self.assertRaises(KeyError):
            full_course("a").leave("z", START)


class OfferTest(unittest.TestCase):
    def test_can_be_accepted_up_to_the_end(self):
        for options, end in (({}, hours(24)), ({"offer_lasts": timedelta(hours=2)}, hours(2))):
            with self.subTest(options):
                course = full_course("a", **options)
                course.leave("p1", START)
                self.assertEqual(course.expire(end), [])
                self.assertIsNone(course.accept("a", end))
                self.assertEqual(course.status("a"), "booked")
                self.assertEqual(course.expire(hours(100)), [])

                late = full_course("a", **options)
                late.leave("p1", START)
                with self.assertRaises(ValueError):
                    late.accept("a", end + SECOND)
                self.assertEqual(late.status("a"), "offered")
                self.assertEqual(late.expire(end + SECOND), ["a"])

    def test_only_an_offer_can_be_accepted(self):
        course = full_course("a")
        for person in ("a", "p1", "z"):
            with self.subTest(person), self.assertRaises(ValueError):
                course.accept(person, START)
        self.assertEqual(course.status("a"), "waiting")

    def test_expire_passes_every_ended_offer_on(self):
        course = full_course("b", "a", "c", "d", "e", places=3)
        course.leave("p1", hours(0))
        course.leave("p2", hours(1))
        course.leave("p3", hours(20))
        self.assertEqual(course.expire(hours(30)), ["b", "a"])
        self.assertEqual([course.status(p) for p in "abcde"], [None, None, "offered", "offered", "offered"])

    def test_the_new_offer_has_its_full_length(self):
        course = full_course("a", "b")
        course.leave("p1", START)
        course.expire(hours(40))
        self.assertEqual(course.expire(hours(64)), [])
        course.accept("b", hours(64))
        self.assertEqual(course.status("b"), "booked")


if __name__ == "__main__":
    unittest.main()
