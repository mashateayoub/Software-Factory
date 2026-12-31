"""People with a card of the town library."""
NAME = "readers"
FIRST_STATUS = "active"
STEPS = {
    "active": ("blocked", "left"),
    "blocked": ("active", "left"),
    "left": (),
}
FIELDS = ("card", "name", "email", "valid_until")

TABLE = """
create table if not exists readers (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    card integer not null,
    name text not null,
    email text,
    valid_until text not null,
    status text not null,
    unique (town_id, card)
);
create index if not exists readers_town on readers (town_id, status);
"""
