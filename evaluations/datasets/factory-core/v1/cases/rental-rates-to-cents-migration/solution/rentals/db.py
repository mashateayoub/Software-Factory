"""Opening the database and bringing its schema up to date."""
import re
import sqlite3
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"


def connect(path):
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def _steps():
    for file in sorted(MIGRATIONS.glob("*.sql")):
        match = re.match(r"(\d{3})_", file.name)
        if match:
            yield int(match.group(1)), file


def migrate(conn):
    """Run the steps this database does not have yet. Returns their numbers. Each step runs as a whole or not at all."""
    conn.execute("CREATE TABLE IF NOT EXISTS schema_steps (step INTEGER PRIMARY KEY)")
    conn.commit()
    have = {row[0] for row in conn.execute("SELECT step FROM schema_steps")}
    done = []
    # A step may build a table again. With foreign keys on, dropping the old one would delete what refers to it,
    # and the switch does nothing inside a transaction. So it is off here, and each step is checked instead.
    conn.execute("PRAGMA foreign_keys = OFF")
    try:
        for step, file in _steps():
            if step in have:
                continue
            sql = file.read_text(encoding="utf-8")
            try:
                conn.executescript(f"BEGIN;\n{sql}\nINSERT INTO schema_steps (step) VALUES ({step});")
                broken = conn.execute("PRAGMA foreign_key_check").fetchone()
                if broken:
                    raise sqlite3.IntegrityError(f"step {step} leaves a broken reference in {broken[0]}")
                conn.commit()
            except sqlite3.Error:
                conn.rollback()
                raise
            done.append(step)
    finally:
        conn.execute("PRAGMA foreign_keys = ON")
    return done
