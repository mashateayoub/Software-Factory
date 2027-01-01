"""All SQL about permits."""
from ..core.rows import changed, insert_row, many, one
from ..core.text import like
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "permits", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from permits where id = ? and town_id = ?", (id, town_id))
    return one(row, "permit", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from permits where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update permits set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "permit", id)


def search(db, town_id, text):
    """By number or by a part of the applicant's name or the street."""
    return many(
        db.execute(
            "with own as (select * from permits where town_id = ?)"
            " select * from own where number = ? or applicant like ? escape '!' or street like ? escape '!'"
            " order by applied_on desc, id",
            (town_id, text, like(text), like(text)),
        )
    )


def late(db, town_id, today):
    """Applications without a decision in time."""
    return many(
        db.execute(
            "select * from permits where town_id = ? and status = 'applied' and decide_by < ? order by decide_by, id",
            (town_id, today),
        )
    )
