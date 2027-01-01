"""Opening the database and bringing its schema up to date."""
import sqlite3

# Entry n brings a database from version n to n + 1 (PRAGMA user_version).
MIGRATIONS = [
    """
    CREATE TABLE tenants (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE requests (
      id INTEGER PRIMARY KEY,
      team_id INTEGER NOT NULL,
      tenant_id INTEGER REFERENCES tenants(id),
      title TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'planned', 'done', 'cancelled')),
      urgency INTEGER NOT NULL DEFAULT 1 CHECK (urgency BETWEEN 1 AND 3)
    );
    """,
    """
    ALTER TABLE requests ADD COLUMN due_on TEXT;
    CREATE INDEX requests_by_tenant ON requests (tenant_id);
    """,
    # The queue in its order (repairs/queue.py), without the finished requests. '~' sorts after every date.
    """
    CREATE INDEX requests_queue ON requests (team_id, urgency DESC, IFNULL(due_on, '~'), id)
      WHERE state IN ('new', 'planned');
    """,
]


def connect(path):
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def migrate(conn):
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    for number, sql in enumerate(MIGRATIONS[version:], version + 1):
        conn.executescript(f"BEGIN;\n{sql}\nPRAGMA user_version = {number};\nCOMMIT;")
