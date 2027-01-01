"""How bookings appear in lists."""
from ..core.text import table

HEADER = ("id", "day", "from", "to", "for")


def line(r):
    return (r["id"], r["day"], r["from_hour"], r["to_hour"], r["booked_by"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
