"""All SQL about bookings."""
from ..core.rows import changed, insert_row, many, one
from ..halls import queries as halls
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "bookings", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from bookings where id = ? and town_id = ?", (id, town_id))
    return one(row, "booking", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from bookings where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update bookings set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "booking", id)


def clashes(db, town_id, hall_id, day, from_hour, to_hour):
    """Confirmed bookings of a hall that overlap with a period."""
    hall = halls.get(db, town_id, hall_id)
    return many(
        db.execute(
            "select * from bookings where hall_id = ? and day = ? and status = 'confirmed'"
            " and from_hour < ? and to_hour > ? order by from_hour",
            (hall["id"], day, to_hour, from_hour),
        )
    )


def of_day(db, town_id, day):
    """For the caretaker: what happens where."""
    return many(
        db.execute(
            "select b.*, h.name as hall from bookings b join halls h on h.id = b.hall_id"
            " where b.town_id = ? and b.day = ? and b.status = 'confirmed' order by h.name, b.from_hour",
            (town_id, day),
        )
    )
