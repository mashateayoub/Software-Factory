"""The calendar of the town."""
NAME = "events"
FIRST_STATUS = "draft"
STEPS = {
    "draft": ("published", "dropped"),
    "published": ("cancelled",),
    "cancelled": (),
    "dropped": (),
}
FIELDS = ("title", "day", "place", "visitors")

TABLE = """
create table if not exists events (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    title text not null,
    day text not null,
    place text not null,
    visitors integer not null default 0,
    status text not null
);
create index if not exists events_town on events (town_id, status);
"""
