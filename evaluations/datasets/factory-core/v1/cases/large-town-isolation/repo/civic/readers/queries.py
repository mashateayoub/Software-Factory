"""All SQL about readers."""
from ..core.rows import changed, insert_row, many, one, value
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "readers", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from readers where id = ? and town_id = ?", (id, town_id))
    return one(row, "reader", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from readers where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update readers set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "reader", id)


def by_card(db, town_id, card):
    row = db.execute("select * from readers where town_id = ? and card = ?", (town_id, card))
    return one(row, "card", card)


def next_card(db, town_id):
    """Cards of each town start at 1001."""
    return value(db.execute("select coalesce(max(card), 1000) + 1 from readers where town_id = ?", (town_id,)))
