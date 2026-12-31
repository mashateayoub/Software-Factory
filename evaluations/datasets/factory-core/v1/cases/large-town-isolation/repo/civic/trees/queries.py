"""All SQL about trees."""
from ..core.rows import changed, insert_row, many, one
from .model import FIELDS, FIRST_STATUS


def insert(db, town_id, values):
    known = {f: values[f] for f in FIELDS if f in values}
    return get(db, town_id, insert_row(db, "trees", {"town_id": town_id, **known, "status": FIRST_STATUS}))


def get(db, town_id, id):
    row = db.execute("select * from trees where id = ? and town_id = ?", (id, town_id))
    return one(row, "tree", id)


def with_status(db, town_id, status):
    return many(
        db.execute("select * from trees where town_id = ? and status = ? order by id", (town_id, status))
    )


def set_status(db, town_id, id, status):
    cursor = db.execute("update trees set status = ? where id = ? and town_id = ?", (status, id, town_id))
    changed(cursor, "tree", id)


def by_number(db, town_id, number):
    row = db.execute("select * from trees where number = ? and town_id = ?", (number, town_id))
    return one(row, "tree", number)


def by_species(db, town_id):
    """Number of standing trees of each species."""
    rows = db.execute(
        "select species, count(*) as trees from trees where town_id = ? and status <> 'felled'"
        " group by species order by trees desc, species",
        (town_id,),
    )
    return {row["species"]: row["trees"] for row in rows}
