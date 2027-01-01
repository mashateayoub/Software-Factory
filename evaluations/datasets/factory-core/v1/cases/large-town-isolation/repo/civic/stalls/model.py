"""Places on the weekly market."""
NAME = "stalls"
FIRST_STATUS = "free"
STEPS = {
    "free": ("rented",),
    "rented": ("free",),
}
FIELDS = ("place", "metres", "power", "trader", "paid_until")

TABLE = """
create table if not exists stalls (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    place text not null,
    metres integer not null,
    power integer not null default 0,
    trader text,
    paid_until text,
    status text not null
);
create index if not exists stalls_town on stalls (town_id, status);
"""
