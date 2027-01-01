"""People who help, and when they have time."""
NAME = "volunteers"
FIRST_STATUS = "active"
STEPS = {
    "active": ("resting", "left"),
    "resting": ("active", "left"),
    "left": (),
}
FIELDS = ("name", "phone", "skills", "hours")

TABLE = """
create table if not exists volunteers (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    name text not null,
    phone text,
    skills text not null,
    hours integer not null default 0,
    status text not null
);
create index if not exists volunteers_town on volunteers (town_id, status);
"""
