"""Halls and rooms that people can rent."""
NAME = "halls"
FIRST_STATUS = "open"
STEPS = {
    "open": ("closed",),
    "closed": ("open",),
}
FIELDS = ("name", "seats", "hour_cents", "kitchen")

TABLE = """
create table if not exists halls (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    name text not null,
    seats integer not null,
    hour_cents integer not null,
    kitchen integer not null default 0,
    status text not null
);
create index if not exists halls_town on halls (town_id, status);
"""
