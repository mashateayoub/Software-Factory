"""For us, not for the towns: how much each table holds. See docs/tenancy.md."""
from ..registry import MODELS


def records_per_table(db):
    return {m.NAME: db.execute(f"select count(*) from {m.NAME}").fetchone()[0] for m in MODELS}


def largest_towns(db, limit=5):
    """Towns by the number of defects, permits and loans together."""
    rows = db.execute(
        "select t.name, count(*) as records from towns t join ("
        " select town_id from defects union all select town_id from permits union all select town_id from loans"
        ") r on r.town_id = t.id group by t.id order by records desc, t.name limit ?",
        (limit,),
    )
    return [(row["name"], row["records"]) for row in rows]
