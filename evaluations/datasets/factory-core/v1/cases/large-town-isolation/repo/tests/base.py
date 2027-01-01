import unittest

from civic.core.db import connect, create_tables
from civic.core.session import Session


class CivicTest(unittest.TestCase):
    """An empty database with two towns, and a clerk in the first one."""

    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        create_tables(self.db)
        self.db.executemany("insert into towns (id, name) values (?, ?)", [(1, "Alderford"), (2, "Birchmoor")])
        self.clerk = Session(1, "clerk")
