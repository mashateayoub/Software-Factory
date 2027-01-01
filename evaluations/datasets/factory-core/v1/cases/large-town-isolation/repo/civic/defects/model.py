"""Broken things in the streets, reported by residents."""
NAME = "defects"
FIRST_STATUS = "open"
STEPS = {
    "open": ("planned", "solved"),
    "planned": ("solved",),
    "solved": (),
}
FIELDS = ("kind", "street", "reported_on", "note")

TABLE = """
create table if not exists defects (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    kind text not null,
    street text not null,
    reported_on text not null,
    note text,
    status text not null
);
create index if not exists defects_town on defects (town_id, status);
"""
