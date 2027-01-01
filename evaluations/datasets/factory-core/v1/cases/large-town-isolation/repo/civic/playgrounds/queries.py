"""All SQL about playgrounds."""
from ..core.rows import changed, insert_row, many, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "playgrounds", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from playgrounds where id = ? and town_id = ?", (id, town_id))
    return one(row, "playground", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from playgrounds where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update playgrounds set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "playground", id)


def unchecked_since(db, town_id, day):
    return many(
        db.execute(
            "select * from playgrounds where town_id = ? and (last_check is null or last_check < ?) order by id",
            (town_id, day),
        )
    )


def set_last_check(db, town_id, id, day):
    cursor = db.execute(
        "update playgrounds set last_check = ? where town_id = ? and id = ?", (day, town_id, id)
    )
    changed(cursor, "playground", id)
