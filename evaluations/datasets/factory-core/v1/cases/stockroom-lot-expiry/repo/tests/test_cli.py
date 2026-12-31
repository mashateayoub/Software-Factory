import contextlib
import io
import os
import tempfile
import unittest

from stockroom.cli import main


class CliTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name

    def call(self, *args, db="stock.db"):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = main(["--db", os.path.join(self.folder, db), *args])
        return code, out.getvalue(), err.getvalue()

    def test_receive_and_list(self):
        self.assertEqual(self.call("receive", "GAUZE-10", "40", "--on", "2026-03-02")[0], 0)
        self.assertIn("GAUZE-10 40 2026-03-02", self.call("lots")[1])

    def test_errors_go_to_standard_error(self):
        code, out, err = self.call("issue", "GAUZE-10", "1")
        self.assertEqual((code, out), (2, ""))
        self.assertTrue(err.startswith("error: "))

    def test_export_and_import(self):
        self.call("receive", "GAUZE-10", "40", "--on", "2026-03-02")
        file = os.path.join(self.folder, "lots.csv")
        self.call("export", file)
        self.assertEqual(self.call("import", file, db="other.db")[1], "1 lots added\n")
        self.assertIn("GAUZE-10 40 2026-03-02", self.call("lots", db="other.db")[1])


if __name__ == "__main__":
    unittest.main()
