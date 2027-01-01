"""Stories in small steps: "+a" joins, "+a*" joins as a member, "-a" leaves, "!a" accepts, "~" expires."""

import unittest
from datetime import datetime, timedelta

from courses.waitlist import Course

ZERO = datetime(2027, 1, 10)


def play(places, story, **options):
    course = Course(places, **options)
    results = []
    for step in story.split():
        minute, what = step.split(":")
        at = ZERO + timedelta(minutes=int(minute))
        name = what[1:].rstrip("*")
        try:
            if what[0] == "+":
                result = course.join(name, at, member=what.endswith("*"))
            elif what[0] == "-":
                result = course.leave(name, at)
            elif what[0] == "!":
                result = course.accept(name, at)
            elif what[0] == "?":
                result = course.status(name)
            else:
                result = "".join(course.expire(at))
        except (KeyError, ValueError) as e:
            result = type(e).__name__
        results.append(result)
    return results


HOUR = {"offer_lasts": timedelta(minutes=60)}


class StoriesTest(unittest.TestCase):
    def story(self, places, *steps, **options):
        text = " ".join(step for step, _ in steps)
        self.assertEqual(play(places, text, **options), [result for _, result in steps])

    def test_line(self):
        self.story(
            1,
            ("0:+a", "booked"), ("1:+b", "waiting"), ("2:+c", "waiting"), ("3:+m*", "waiting"), ("4:+n*", "waiting"),
            ("5:-a", "m"), ("6:?m", "offered"), ("7:+x", "waiting"), ("8:-m", "n"), ("9:-n", "b"), ("10:-c", None),
            ("11:?x", "waiting"), ("12:-b", "x"), ("13:-x", None), ("14:+a", "booked"),
        )

    def test_twice_and_unknown(self):
        self.story(
            1,
            ("0:+a", "booked"), ("0:+b", "waiting"), ("0:+c", "waiting"), ("0:+a", "ValueError"), ("0:+b", "ValueError"),
            ("1:-a", "b"), ("1:+b", "ValueError"), ("1:-z", "KeyError"), ("1:?z", None), ("1:!c", "ValueError"), ("1:?c", "waiting"),
            ("1:-b", "c"),
        )

    def test_end_of_an_offer(self):
        self.story(
            2,
            ("0:+a", "booked"), ("0:+b", "booked"), ("0:+z", "waiting"), ("0:+y", "waiting"), ("0:+x", "waiting"), ("0:+w", "waiting"),
            ("0:-a", "z"), ("5:-b", "y"), ("60:~", ""), ("61:!z", "ValueError"), ("61:?z", "offered"), ("61:~", "z"), ("61:?z", None),
            ("61:?y", "offered"), ("90:?x", "offered"), ("90:~", "y"), ("121:!x", None), ("150:!w", None), ("999:~", ""),
            **HOUR,
        )

    def test_several_offers_end(self):
        self.story(
            2,
            ("0:+a", "booked"), ("0:+b", "booked"), ("0:+z", "waiting"), ("0:+y", "waiting"), ("0:+x", "waiting"), ("0:+w", "waiting"),
            ("0:-a", "z"), ("5:-b", "y"), ("200:~", "zy"), ("260:!x", None), ("260:!w", None), ("260:?w", "booked"),
            **HOUR,
        )

    def test_a_day_by_default(self):
        self.story(1, ("0:+a", "booked"), ("0:+b", "waiting"), ("0:-a", "b"), ("1441:!b", "ValueError"), ("1440:!b", None))


if __name__ == "__main__":
    unittest.main()
