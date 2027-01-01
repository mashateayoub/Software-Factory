"""Opens the database and creates the tables of all modules."""
import sqlite3

SHARED = """
create table if not exists towns (id integer primary key, name text not null unique);
create table if not exists holidays (day text primary key, name text not null);
create table if not exists postcodes (code text primary key, place text not null);
"""


def connect(path=":memory:"):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("pragma foreign_keys = on")
    return db


def create_tables(db):
    from ..registry import MODELS

    db.executescript(SHARED)
    for model in MODELS:
        db.executescript(model.TABLE)
