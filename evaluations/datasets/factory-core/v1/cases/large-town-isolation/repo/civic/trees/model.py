"""Trees on public ground, each with a number plate."""
NAME = "trees"
FIRST_STATUS = "healthy"
STEPS = {
    "healthy": ("watched", "felled"),
    "watched": ("healthy", "felled"),
    "felled": (),
}
FIELDS = ("number", "species", "street", "planted", "checked_on")

TABLE = """
create table if not exists trees (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    number integer not null,
    species text not null,
    street text not null,
    planted integer,
    checked_on text,
    status text not null,
    unique (town_id, number)
);
create index if not exists trees_town on trees (town_id, status);
"""
