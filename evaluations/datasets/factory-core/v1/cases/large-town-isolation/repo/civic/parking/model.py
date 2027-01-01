"""Parking permits for residents."""
NAME = "parking"
FIRST_STATUS = "valid"
STEPS = {
    "valid": ("revoked", "expired"),
    "revoked": (),
    "expired": (),
}
FIELDS = ("plate", "zone", "holder", "valid_until")

TABLE = """
create table if not exists parking (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    plate text not null,
    zone text not null,
    holder text not null,
    valid_until text not null,
    status text not null
);
create index if not exists parking_town on parking (town_id, status);
"""
