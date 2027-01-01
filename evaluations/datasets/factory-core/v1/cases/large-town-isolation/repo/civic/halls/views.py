"""How halls appear in lists."""
from ..core.text import euros, table

HEADER = ("hall", "seats", "per hour", "status")


def line(r):
    return (r["name"], r["seats"], euros(r["hour_cents"]), r["status"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
