"""All SQL about lights."""
from ..core.rows import changed, insert_row, many, one, value
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "lights", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from lights where id = ? and town_id = ?", (id, town_id))
    return one(row, "street light", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from lights where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update lights set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "street light", id)


def broken_by_street(db, town_id):
    rows = db.execute(
        "select street, count(*) as lights from lights where status = 'broken' and town_id = ? group by street",
        (town_id,),
    )
    return {row["street"]: row["lights"] for row in rows}


def total_watts(db, town_id):
    return value(
        db.execute("select coalesce(sum(watts), 0) from lights where town_id = ? and status = 'on'", (town_id,))
    )
