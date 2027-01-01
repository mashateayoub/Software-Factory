"""All SQL about stalls."""
from ..core.rows import changed, insert_row, many, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "stalls", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from stalls where id = ? and town_id = ?", (id, town_id))
    return one(row, "stall", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from stalls where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update stalls set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "stall", id)


def unpaid(db, town_id, today):
    return many(
        db.execute(
            "select * from stalls where town_id = ? and status = 'rented'"
            " and (paid_until is null or paid_until < ?) order by place",
            (town_id, today),
        )
    )


def assign(db, town_id, id, trader, paid_until):
    cursor = db.execute(
        "update stalls set trader = ?, paid_until = ?, status = 'rented'"
        " where town_id = ? and id = ? and status = 'free'",
        (trader, paid_until, town_id, id),
    )
    changed(cursor, "free stall", id)
