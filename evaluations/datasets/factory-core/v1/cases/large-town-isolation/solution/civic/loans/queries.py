"""All SQL about loans."""
from ..core.rows import changed, insert_row, many, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "loans", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from loans where id = ? and town_id = ?", (id, town_id))
    return one(row, "loan", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from loans where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update loans set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "loan", id)


def of_card(db, town_id, card):
    return many(
        db.execute(
            "select * from loans where town_id = ? and card = ? and status = 'lent' order by due_on, id",
            (town_id, card),
        )
    )


def overdue(db, town_id, today):
    """With name and address of the reader, for the reminders."""
    return many(
        db.execute(
            "select l.id, l.title, l.due_on, r.name, r.email from loans l"
            " join readers r on r.town_id = l.town_id and r.card = l.card"
            " where l.town_id = ? and l.status = 'lent' and l.due_on < ? order by l.due_on, l.id",
            (town_id, today),
        )
    )


def extend(db, town_id, id, due_on):
    cursor = db.execute(
        "update loans set due_on = ? where id = ? and town_id = ? and status = 'lent'", (due_on, id, town_id)
    )
    changed(cursor, "loan", id)
