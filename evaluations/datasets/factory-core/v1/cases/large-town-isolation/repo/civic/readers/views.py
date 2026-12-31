"""How readers appear in lists."""
from ..core.text import table

HEADER = ("card", "name", "until", "status")


def line(r):
    return (r["card"], r["name"], r["valid_until"], r["status"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
