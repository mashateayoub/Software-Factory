"""Rows leave the queries as plain dicts."""
from .errors import NotFound


def many(cursor):
    return [dict(row) for row in cursor]


def one(cursor, what, key):
    row = cursor.fetchone()
    if row is None:
        raise NotFound(what, key)
    return dict(row)


def value(cursor):
    return cursor.fetchone()[0]


def changed(cursor, what, key):
    """For updates of a single record."""
    if cursor.rowcount == 0:
        raise NotFound(what, key)


def insert_row(db, table, values):
    """Columns that are left out get the default of the table. Returns the id."""
    columns = ", ".join(values)
    sql = f"insert into {table} ({columns}) values ({marks(values)})"
    return db.execute(sql, tuple(values.values())).lastrowid


def marks(values):
    """The question marks for `in (...)`."""
    return ", ".join("?" * len(values))
