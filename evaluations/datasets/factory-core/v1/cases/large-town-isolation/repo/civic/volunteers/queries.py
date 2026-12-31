"""All SQL about volunteers."""
from ..core.rows import changed, insert_row, many, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "volunteers", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from volunteers where id = ? and town_id = ?", (id, town_id))
    return one(row, "volunteer", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from volunteers where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update volunteers set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "volunteer", id)


def with_skill(db, town_id, skill):
    """`skills` is a list such as `,driving,cooking,`."""
    return many(
        db.execute(
            "select * from volunteers where town_id = ? and status = 'active' and instr(skills, ?) > 0"
            " order by hours, id",
            (town_id, f",{skill},"),
        )
    )


def add_hours(db, town_id, id, hours):
    cursor = db.execute("update volunteers set hours = hours + ? where id = ? and town_id = ?", (hours, id, town_id))
    changed(cursor, "volunteer", id)
