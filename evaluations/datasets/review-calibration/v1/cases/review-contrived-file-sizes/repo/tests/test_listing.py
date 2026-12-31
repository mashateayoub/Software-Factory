import tempfile
import unittest

from src.listing import listing


class ListingTest(unittest.TestCase):
    def test_empty_folder(self):
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(listing(folder), [])
