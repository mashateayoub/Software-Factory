"""Containers for glass, paper and clothes."""
NAME = "containers"
FIRST_STATUS = "in_use"
STEPS = {
    "in_use": ("repair", "gone"),
    "repair": ("in_use", "gone"),
    "gone": (),
}
FIELDS = ("place", "kind", "litres", "emptied_on", "percent_full")

TABLE = """
create table if not exists containers (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    place text not null,
    kind text not null,
    litres integer not null,
    emptied_on text,
    percent_full integer not null default 0,
    status text not null
);
create index if not exists containers_town on containers (town_id, status);
"""
