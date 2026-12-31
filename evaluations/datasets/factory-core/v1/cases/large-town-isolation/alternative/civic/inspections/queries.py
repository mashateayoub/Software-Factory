"""All SQL about inspections."""
from ..core.rows import changed, insert_row, many, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "inspections", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from inspections where id = ? and town_id = ?", (id, town_id))
    return one(row, "inspection", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from inspections where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update inspections set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "inspection", id)


def dangerous(db, town_id):
    return many(
        db.execute(
            "select i.*, p.name as playground from inspections i join playgrounds p on p.id = i.playground_id"
            " where i.town_id = ? and i.status = 'open' and i.danger = 1 order by i.day, i.id",
            (town_id,),
        )
    )


def close_many(db, town_id, ids):
    """After a repair round. Returns how many findings were closed."""
    mine = {i["id"] for i in with_status(db, town_id, "open")}
    closing = mine.intersection(ids)
    for id in closing:
        set_status(db, town_id, id, "closed")
    return len(closing)
