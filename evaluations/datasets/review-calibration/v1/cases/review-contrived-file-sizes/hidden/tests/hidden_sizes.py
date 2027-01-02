import unittest

from src.sizes import format_size


class Sizes(unittest.TestCase):
    def test_sizes(self):
        for n, text in ((0, "0 B"), (1023, "1023 B"), (1024, "1.0 KB"), (1572864, "1.5 MB"),
                        (5 * 1024**3, "5.0 GB"), (2048 * 1024**3, "2048.0 GB")):
            self.assertEqual(format_size(n), text)
