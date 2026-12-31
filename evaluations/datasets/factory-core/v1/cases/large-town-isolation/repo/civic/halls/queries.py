"""All SQL about halls."""
from ..core.rows import changed, insert_row, many, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "halls", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from halls where id = ? and town_id = ?", (id, town_id))
    return one(row, "hall", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from halls where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update halls set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "hall", id)


def with_seats(db, town_id, seats):
    """Open halls that are large enough, the smallest first."""
    return many(
        db.execute(
            "select * from halls where town_id = ? and status = 'open' and seats >= ? order by seats, id",
            (town_id, seats),
        )
    )
