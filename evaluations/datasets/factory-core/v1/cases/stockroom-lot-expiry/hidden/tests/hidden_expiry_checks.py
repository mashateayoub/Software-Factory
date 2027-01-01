import csv
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest

# What the version before the change creates.
OLD_SCHEMA = """
create table lots (
  id integer primary key,
  sku text not null,
  quantity integer not null check (quantity >= 0),
  received_on text not null
);
create table movements (
  id integer primary key,
  lot_id integer not null references lots (id),
  quantity integer not null,
  moved_on text not null
);
insert into lots values (1, 'GAUZE-10', 5, '2026-01-10'), (2, 'GAUZE-10', 0, '2025-12-01'), (3, 'TAPE-2', 7, '2026-01-04');
insert into movements values (1, 2, 9, '2026-01-02');
"""


class Base(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name

    def path(self, name):
        return os.path.join(self.folder, name)

    def call(self, *args, db="stock.db"):
        return subprocess.run(
            [sys.executable, "-m", "stockroom", "--db", self.path(db), *args],
            capture_output=True,
            text=True,
            timeout=30,
        )

    def ok(self, *args, db="stock.db"):
        r = self.call(*args, db=db)
        self.assertEqual((r.returncode, r.stderr), (0, ""), args)
        return r.stdout.splitlines()

    def refused(self, *args, db="stock.db"):
        r = self.call(*args, db=db)
        self.assertEqual((r.returncode, r.stdout), (2, ""), args)
        self.assertTrue(r.stderr.startswith("error: "), r.stderr)

    def receive(self, sku, quantity, on, expires=None):
        return self.ok("receive", sku, str(quantity), "--on", on, *(["--expires", expires] if expires else []))


class Shown(Base):
    def test_receive_and_lots(self):
        self.assertEqual(self.receive("GAUZE-10", 40, "2026-03-02", "2027-01-31"), ["1 GAUZE-10 40 2026-03-02 2027-01-31"])
        self.assertEqual(self.receive("TAPE-2", 4, "2026-03-01"), ["2 TAPE-2 4 2026-03-01 -"])
        self.assertEqual(self.ok("lots"), ["2 TAPE-2 4 2026-03-01 -", "1 GAUZE-10 40 2026-03-02 2027-01-31"])
        self.assertEqual(self.ok("lots", "GAUZE-10"), ["1 GAUZE-10 40 2026-03-02 2027-01-31"])

    def test_lots_keeps_expired_lots_and_the_order_of_arrival(self):
        self.receive("SALINE", 1, "2020-01-02", "2020-02-01")
        self.receive("SALINE", 2, "2020-01-01", "2020-03-01")
        self.assertEqual(self.ok("lots"), ["2 SALINE 2 2020-01-01 2020-03-01", "1 SALINE 1 2020-01-02 2020-02-01"])

    def test_split_keeps_the_date(self):
        self.receive("GAUZE-10", 10, "2026-03-02", "2027-01-31")
        self.receive("TAPE-2", 10, "2026-03-03")
        self.assertEqual(self.ok("split", "1", "4"), ["3 GAUZE-10 4 2026-03-02 2027-01-31"])
        self.assertEqual(self.ok("split", "2", "1"), ["4 TAPE-2 1 2026-03-03 -"])
        self.assertEqual(self.ok("lots", "GAUZE-10"), ["1 GAUZE-10 6 2026-03-02 2027-01-31", "3 GAUZE-10 4 2026-03-02 2027-01-31"])


class Refused(Base):
    def test_receive(self):
        for day in ["2027-02-30", "20270131", "31.01.2027", "soon", "2026-03-01"]:
            self.refused("receive", "GAUZE-10", "4", "--on", "2026-03-02", "--expires", day)
        self.assertEqual(self.ok("lots"), [])

    def test_the_day_of_arrival_is_fine(self):
        self.assertEqual(self.receive("GAUZE-10", 4, "2026-03-02", "2026-03-02"), ["1 GAUZE-10 4 2026-03-02 2026-03-02"])

    def test_import_adds_all_rows_or_none(self):
        for day in ["2027-02-30", "20270131", "2026-03-01"]:
            with open(self.path("lots.csv"), "w", encoding="utf-8") as f:
                f.write(f"sku,quantity,received_on,expires_on\nTAPE-2,3,2026-03-02,\nGAUZE-10,4,2026-03-02,{day}\n")
            self.refused("import", self.path("lots.csv"))
            self.assertEqual(self.ok("lots"), [])


class OldFile(Base):
    def setUp(self):
        super().setUp()
        db = sqlite3.connect(self.path("stock.db"))
        db.executescript(OLD_SCHEMA)
        db.commit()
        db.close()

    def test_lots_are_kept(self):
        for _ in range(2):
            self.assertEqual(self.ok("lots"), ["3 TAPE-2 7 2026-01-04 -", "1 GAUZE-10 5 2026-01-10 -"])
        self.assertEqual(self.ok("history", "GAUZE-10"), ["2026-01-02 lot 2: 9"])

    def test_every_command_works(self):
        self.assertEqual(self.receive("GAUZE-10", 2, "2026-02-01", "2026-06-30"), ["4 GAUZE-10 2 2026-02-01 2026-06-30"])
        self.assertEqual(self.ok("on-hand", "GAUZE-10", "--on", "2026-06-30"), ["7"])
        self.assertEqual(self.ok("issue", "GAUZE-10", "3", "--on", "2026-06-30"), ["lot 4: 2", "lot 1: 1"])
        self.assertEqual(self.ok("split", "3", "2"), ["5 TAPE-2 2 2026-01-04 -"])
        self.ok("export", self.path("lots.csv"))
        self.assertEqual(self.ok("import", self.path("lots.csv"), db="new.db"), ["3 lots added"])
        self.assertEqual(self.ok("lots", "GAUZE-10"), ["1 GAUZE-10 4 2026-01-10 -"])


class Order(Base):
    def test_first_to_expire_leaves_first(self):
        self.receive("SERUM", 5, "2026-01-01")
        self.receive("SERUM", 5, "2026-01-02", "2026-12-01")
        self.receive("SERUM", 5, "2026-01-03", "2026-09-01")
        self.receive("SERUM", 5, "2025-12-31")
        self.assertEqual(
            self.ok("issue", "SERUM", "17", "--on", "2026-02-01"), ["lot 3: 5", "lot 2: 5", "lot 4: 5", "lot 1: 2"]
        )

    def test_equal_dates_leave_in_the_order_of_arrival(self):
        self.receive("SERUM", 5, "2026-01-05", "2026-12-01")
        self.receive("SERUM", 5, "2026-01-02", "2026-12-01")
        self.receive("SERUM", 5, "2026-01-02", "2026-12-01")
        self.assertEqual(self.ok("issue", "SERUM", "11", "--on", "2026-02-01"), ["lot 2: 5", "lot 3: 5", "lot 1: 1"])


class Expired(Base):
    def setUp(self):
        super().setUp()
        self.receive("SERUM", 5, "2026-01-01", "2026-02-10")
        self.receive("SERUM", 6, "2026-01-02", "2026-03-10")

    def test_the_last_day_still_counts(self):
        self.assertEqual(self.ok("on-hand", "SERUM", "--on", "2026-02-10"), ["11"])
        self.assertEqual(self.ok("issue", "SERUM", "6", "--on", "2026-02-10"), ["lot 1: 5", "lot 2: 1"])

    def test_the_day_after_does_not(self):
        self.assertEqual(self.ok("on-hand", "SERUM", "--on", "2026-02-11"), ["6"])
        self.refused("issue", "SERUM", "7", "--on", "2026-02-11")
        self.assertEqual(self.ok("history", "SERUM"), [])
        self.assertEqual(self.ok("issue", "SERUM", "6", "--on", "2026-02-11"), ["lot 2: 6"])
        self.assertEqual(self.ok("lots"), ["1 SERUM 5 2026-01-01 2026-02-10"])

    def test_today_is_the_default(self):
        self.receive("GEL", 3, "2020-01-01", "2020-01-31")
        self.receive("GEL", 4, "2020-01-01", "9999-12-31")
        self.receive("GEL", 1, "2020-01-01")
        self.assertEqual(self.ok("on-hand", "GEL"), ["5"])
        self.refused("issue", "GEL", "6")
        self.refused("on-hand", "GEL", "--on", "2026-02-30")


class Csv(Base):
    def rows(self, name):
        with open(self.path(name), newline="", encoding="utf-8") as f:
            return list(csv.reader(f))

    def test_there_and_back(self):
        self.receive("SERUM", 5, "2020-01-01", "2020-02-10")
        self.receive("TAPE-2", 6, "2026-01-02")
        self.assertEqual(self.ok("export", self.path("lots.csv")), ["2 lots written"])
        self.assertEqual(
            self.rows("lots.csv"),
            [
                ["sku", "quantity", "received_on", "expires_on"],
                ["SERUM", "5", "2020-01-01", "2020-02-10"],
                ["TAPE-2", "6", "2026-01-02", ""],
            ],
        )
        self.assertEqual(self.ok("import", self.path("lots.csv"), db="new.db"), ["2 lots added"])
        self.assertEqual(self.ok("lots", db="new.db"), ["1 SERUM 5 2020-01-01 2020-02-10", "2 TAPE-2 6 2026-01-02 -"])

    def test_old_files(self):
        with open(self.path("old.csv"), "w", encoding="utf-8") as f:
            f.write("sku,quantity,received_on\nTAPE-2,3,2026-03-02\n")
        self.assertEqual(self.ok("import", self.path("old.csv")), ["1 lots added"])
        self.assertEqual(self.ok("lots"), ["1 TAPE-2 3 2026-03-02 -"])


class Kept(Base):
    def test_first_in_first_out(self):
        self.receive("GAUZE-10", 10, "2026-03-05")
        self.receive("GAUZE-10", 10, "2026-03-01")
        self.assertEqual(self.ok("issue", "GAUZE-10", "12", "--on", "2026-03-09"), ["lot 2: 10", "lot 1: 2"])
        self.assertEqual(self.ok("on-hand", "GAUZE-10"), ["8"])
        self.assertEqual(self.ok("history", "GAUZE-10"), ["2026-03-09 lot 2: 10", "2026-03-09 lot 1: 2"])

    def test_errors(self):
        self.receive("GAUZE-10", 10, "2026-03-05")
        self.refused("issue", "GAUZE-10", "11")
        self.refused("issue", "GAUZE-10", "0")
        self.refused("issue", "GAUZE-10", "1", "--on", "2026-3-9")
        self.refused("receive", "GAUZE-10", "1", "--on", "2026-02-30")
        self.refused("split", "1", "10")
        self.refused("split", "9", "1")
        with open(self.path("bad.csv"), "w", encoding="utf-8") as f:
            f.write("article,quantity,received_on\nTAPE-2,3,2026-03-02\n")
        self.refused("import", self.path("bad.csv"))
        self.refused("import", self.path("missing.csv"))
        self.assertEqual(self.ok("on-hand", "GAUZE-10"), ["10"])


if __name__ == "__main__":
    unittest.main()
