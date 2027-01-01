"""How events appear in lists."""
from ..core.text import table

HEADER = ("day", "title", "place", "status")


def line(r):
    return (r["day"], r["title"], r["place"], r["status"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
