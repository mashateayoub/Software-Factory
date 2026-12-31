"""All SQL about keys."""
from ..core.rows import changed, insert_row, many, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "keys", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from keys where id = ? and town_id = ?", (id, town_id))
    return one(row, "key", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from keys where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update keys set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "key", id)


def hand_out(db, town_id, id, holder, day):
    cursor = db.execute(
        "update keys set holder = ?, since = ?, status = 'handed_out'"
        " where id = ? and town_id = ? and status = 'in_safe'",
        (holder, day, id, town_id),
    )
    changed(cursor, "key in the safe", id)


def doors_with_lost_keys(db, town_id):
    """These locks have to be changed."""
    rows = db.execute(
        "select distinct door from keys where town_id = ? and status = 'lost' order by door", (town_id,)
    )
    return [row["door"] for row in rows]
