"""All SQL about containers."""
from ..core.rows import changed, insert_row, many, marks, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "containers", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from containers where id = ? and town_id = ?", (id, town_id))
    return one(row, "container", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from containers where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update containers set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "container", id)


def to_empty(db, town_id, today):
    """Nearly full, or not emptied for four weeks."""
    return many(
        db.execute(
            "select * from containers where town_id = ? and status = 'in_use'"
            " and (percent_full >= 80 or emptied_on is null or julianday(?) - julianday(emptied_on) > 28)"
            " order by percent_full desc, id",
            (town_id, today),
        )
    )


def set_emptied(db, town_id, ids, day):
    if not ids:
        return 0
    cursor = db.execute(
        f"update containers set emptied_on = ?, percent_full = 0 where town_id = ? and id in ({marks(ids)})",
        (day, town_id, *ids),
    )
    return cursor.rowcount
