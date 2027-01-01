"""How playgrounds appear in lists."""
from ..core.text import table

HEADER = ("name", "pieces", "checked", "status")


def line(r):
    return (r["name"], r["pieces"], r["last_check"], r["status"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
