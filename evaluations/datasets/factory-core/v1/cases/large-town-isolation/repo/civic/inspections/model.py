"""Findings from the checks of playgrounds."""
NAME = "inspections"
FIRST_STATUS = "open"
STEPS = {
    "open": ("closed",),
    "closed": (),
}
FIELDS = ("playground_id", "day", "finding", "danger")

TABLE = """
create table if not exists inspections (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    playground_id integer not null references playgrounds (id),
    day text not null,
    finding text not null,
    danger integer not null default 0,
    status text not null
);
create index if not exists inspections_town on inspections (town_id, status);
"""
