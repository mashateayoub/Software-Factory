"""All SQL about events."""
from ..core.rows import changed, insert_row, many, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "events", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from events where id = ? and town_id = ?", (id, town_id))
    return one(row, "event", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from events where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update events set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "event", id)


def between(db, town_id, start, end):
    return many(
        db.execute(
            "select * from events where town_id = ? and status = 'published' and day between ? and ? order by day, id",
            (town_id, start, end),
        )
    )


def busiest_day(db, town_id):
    row = db.execute(
        "select day, sum(visitors) as visitors from events where town_id = ? and status = 'published'"
        " group by day order by visitors desc, day limit 1",
        (town_id,),
    ).fetchone()
    return dict(row) if row else None
