"""All SQL about dogs."""
from ..core.rows import changed, insert_row, many, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "dogs", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from dogs where id = ? and town_id = ?", (id, town_id))
    return one(row, "dog", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from dogs where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update dogs set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "dog", id)


def of_owner(db, town_id, owner):
    return many(
        db.execute(
            "select * from dogs where owner = ? and town_id = ? and status = 'registered' order by tag",
            (owner, town_id),
        )
    )


def unpaid_owners(db, town_id, year):
    rows = db.execute(
        "select distinct owner from dogs where town_id = ? and status = 'registered' and assistance = 0"
        " and coalesce(paid_year, 0) < ? order by owner",
        (town_id, year),
    )
    return [row["owner"] for row in rows]
