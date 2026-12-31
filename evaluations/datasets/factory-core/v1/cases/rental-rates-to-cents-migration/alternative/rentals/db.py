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


def _read_cents(text):
    """Used by step 3. An unreadable rate raises, which stops the step."""
    match = re.fullmatch(r"([0-9]+)(?:[.,]([0-9]{1,2}))?", text.strip(" "))
    if not match:
        raise ValueError(f"cannot read the rate {text!r}")
    return int(match.group(1)) * 100 + int((match.group(2) or "0").ljust(2, "0"))


def migrate(conn):
    """Run the steps this database does not have yet. Returns their numbers. Each step runs as a whole or not at all."""
    conn.execute("CREATE TABLE IF NOT EXISTS schema_steps (step INTEGER PRIMARY KEY)")
    conn.commit()
    have = {row[0] for row in conn.execute("SELECT step FROM schema_steps")}
    done = []
    conn.create_function("read_cents", 1, _read_cents, deterministic=True)
    for step, file in _steps():
        if step in have:
            continue
        sql = file.read_text(encoding="utf-8")
        try:
            conn.executescript(f"BEGIN;\n{sql}\nINSERT INTO schema_steps (step) VALUES ({step});\nCOMMIT;")
        except sqlite3.Error:
            conn.rollback()
            raise
        done.append(step)
    return done
