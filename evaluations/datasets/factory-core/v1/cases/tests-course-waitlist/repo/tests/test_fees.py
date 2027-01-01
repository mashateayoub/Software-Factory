import unittest

from courses.fees import fee


class FeeTest(unittest.TestCase):
    def test_member(self):
        self.assertEqual(fee(9000, member=True), 7200)

    def test_late_start(self):
        self.assertEqual(fee(9000, sessions_missed=3), 6300)

    def test_more_sessions_missed_than_there_are(self):
        with self.assertRaises(ValueError):
            fee(9000, sessions_missed=11)


if __name__ == "__main__":
    unittest.main()
