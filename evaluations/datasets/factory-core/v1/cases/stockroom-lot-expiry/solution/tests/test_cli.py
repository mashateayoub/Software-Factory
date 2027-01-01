import contextlib
import io
import os
import sqlite3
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

    def test_the_expiry_date_is_shown_and_exported(self):
        self.call("receive", "SERUM", "4", "--on", "2026-03-02", "--expires", "2026-09-30")
        self.call("receive", "TAPE-2", "1", "--on", "2026-03-03")
        self.assertEqual(self.call("lots")[1], "1 SERUM 4 2026-03-02 2026-09-30\n2 TAPE-2 1 2026-03-03 -\n")
        file = os.path.join(self.folder, "lots.csv")
        self.call("export", file)
        self.call("import", file, db="other.db")
        self.assertEqual(self.call("lots", db="other.db")[1], self.call("lots")[1])

    def test_files_from_before_expiry_dates(self):
        db = sqlite3.connect(os.path.join(self.folder, "stock.db"))
        db.executescript(
            """create table lots (id integer primary key, sku text not null,
                 quantity integer not null check (quantity >= 0), received_on text not null);
               insert into lots values (1, 'GAUZE-10', 5, '2026-01-10');"""
        )
        db.close()
        file = os.path.join(self.folder, "old.csv")
        with open(file, "w", encoding="utf-8") as f:
            f.write("sku,quantity,received_on\nTAPE-2,3,2026-03-02\n")
        self.assertEqual(self.call("import", file)[1], "1 lots added\n")
        self.assertEqual(self.call("lots")[1], "1 GAUZE-10 5 2026-01-10 -\n2 TAPE-2 3 2026-03-02 -\n")


if __name__ == "__main__":
    unittest.main()
