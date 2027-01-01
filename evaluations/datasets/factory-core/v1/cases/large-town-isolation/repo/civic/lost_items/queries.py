"""All SQL about lost items."""
from ..core.rows import changed, insert_row, many, one
from ..core.text import like
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "lost_items", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from lost_items where id = ? and town_id = ?", (id, town_id))
    return one(row, "lost item", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from lost_items where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update lost_items set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "lost item", id)


def search(db, town_id, text):
    return many(
        db.execute(
            "select * from lost_items where town_id = ? and status = 'kept'"
            " and (what like ? escape '!' or found_at like ? escape '!') order by found_on desc, id",
            (town_id, like(text), like(text)),
        )
    )


def found_before(db, town_id, day):
    return many(
        db.execute(
            "select * from lost_items where found_on < ? and status = 'kept' and town_id = ? order by found_on, id",
            (day, town_id),
        )
    )
