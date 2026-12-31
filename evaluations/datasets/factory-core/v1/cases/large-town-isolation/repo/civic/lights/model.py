"""Street lights."""
NAME = "lights"
FIRST_STATUS = "on"
STEPS = {
    "on": ("broken", "removed"),
    "broken": ("on", "removed"),
    "removed": (),
}
FIELDS = ("number", "street", "watts", "led")

TABLE = """
create table if not exists lights (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    number integer not null,
    street text not null,
    watts integer not null,
    led integer not null default 0,
    status text not null,
    unique (town_id, number)
);
create index if not exists lights_town on lights (town_id, status);
"""
