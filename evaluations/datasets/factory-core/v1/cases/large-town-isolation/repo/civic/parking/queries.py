"""All SQL about parking."""
from ..core.rows import changed, insert_row, many, one, value
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "parking", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from parking where id = ? and town_id = ?", (id, town_id))
    return one(row, "parking permit", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from parking where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update parking set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "parking permit", id)


def valid_for(db, town_id, plate, zone, day):
    """Whether a car may stand in a zone. Used by the inspectors on the street."""
    return bool(
        value(
            db.execute(
                "select exists (select 1 from parking where town_id = ? and plate = ? and zone = ?"
                " and status = 'valid' and valid_until >= ?)",
                (town_id, plate, zone, day),
            )
        )
    )


def expire(db, town_id, today):
    """Runs every night for each town."""
    return db.execute(
        "update parking set status = 'expired' where town_id = ? and status = 'valid' and valid_until < ?",
        (town_id, today),
    ).rowcount
