"""Registered dogs and their yearly tax."""
NAME = "dogs"
FIRST_STATUS = "registered"
STEPS = {
    "registered": ("gone",),
    "gone": (),
}
FIELDS = ("tag", "name", "owner", "assistance", "paid_year")

TABLE = """
create table if not exists dogs (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    tag integer not null,
    name text not null,
    owner text not null,
    assistance integer not null default 0,
    paid_year integer,
    status text not null,
    unique (town_id, tag)
);
create index if not exists dogs_town on dogs (town_id, status);
"""
