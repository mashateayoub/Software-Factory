"""All SQL about defects."""
from ..core.rows import changed, insert_row, many, one, value
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "defects", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from defects where id = ? and town_id = ?", (id, town_id))
    return one(row, "defect", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from defects where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update defects set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "defect", id)


def on_street(db, town_id, street):
    return many(
        db.execute(
            "select * from defects where town_id = ? and street = ? and status <> 'solved' order by reported_on, id",
            (town_id, street),
        )
    )


def count_open(db, town_id, kind=None):
    """For the start page. Without a kind, all open defects count."""
    sql, args = "select count(*) from defects where town_id = ? and status = 'open'", [town_id]
    if kind:
        sql, args = sql + " and kind = ?", [*args, kind]
    return value(db.execute(sql, args))


def oldest_open(db, town_id):
    return value(
        db.execute("select min(reported_on) from defects where town_id = ? and status = 'open'", (town_id,))
    )
