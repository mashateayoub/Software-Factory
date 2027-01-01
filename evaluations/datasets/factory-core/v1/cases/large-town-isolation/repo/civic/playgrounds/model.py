"""Playgrounds and their equipment."""
NAME = "playgrounds"
FIRST_STATUS = "open"
STEPS = {
    "open": ("closed",),
    "closed": ("open",),
}
FIELDS = ("name", "pieces", "last_check")

TABLE = """
create table if not exists playgrounds (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    name text not null,
    pieces integer not null,
    last_check text,
    status text not null
);
create index if not exists playgrounds_town on playgrounds (town_id, status);
"""
