import tempfile
import unittest
from pathlib import Path

from civic.cli import main
from civic.core.db import connect, create_tables
from civic.halls.queries import insert


class Cli(unittest.TestCase):
    def test_lists_the_records_of_a_town(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder, "towns.db"))
            db = connect(path)
            create_tables(db)
            db.execute("insert into towns values (1, 'Alderford')")
            insert(db, 1, {"name": "Old School", "seats": 80, "hour_cents": 2550, "kitchen": 1})
            db.commit()
            db.close()
            lines = []
            main([path, "Alderford", "halls", "open"], lines.append)
        self.assertEqual(lines[0].splitlines()[1].split(), ["Old", "School", "80", "25.50", "EUR", "open"])
