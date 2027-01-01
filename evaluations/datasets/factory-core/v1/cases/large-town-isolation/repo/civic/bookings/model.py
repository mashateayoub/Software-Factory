"""Bookings of halls."""
NAME = "bookings"
FIRST_STATUS = "requested"
STEPS = {
    "requested": ("confirmed", "refused"),
    "confirmed": ("cancelled",),
    "refused": (),
    "cancelled": (),
}
FIELDS = ("hall_id", "day", "from_hour", "to_hour", "booked_by")

TABLE = """
create table if not exists bookings (
    id integer primary key autoincrement,
    town_id integer not null references towns (id),
    hall_id integer not null references halls (id),
    day text not null,
    from_hour integer not null,
    to_hour integer not null,
    booked_by text not null,
    status text not null
);
create index if not exists bookings_town on bookings (town_id, status);
"""
