import sqlite3

SCHEMA = """
CREATE TABLE suppliers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL
);
CREATE TABLE bills (
    id INTEGER PRIMARY KEY,
    company_id INTEGER NOT NULL,
    supplier_id INTEGER NOT NULL REFERENCES suppliers (id),
    amount_cents INTEGER NOT NULL,
    due_date TEXT,
    status TEXT NOT NULL CHECK (status IN ('open', 'paid'))
);
CREATE INDEX bills_by_company ON bills (company_id, due_date);
"""


def connect(path=":memory:"):
    connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    return connection


def create_schema(connection):
    connection.executescript(SCHEMA)
