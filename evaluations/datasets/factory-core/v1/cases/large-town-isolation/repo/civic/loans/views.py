"""How loans appear in lists."""
from ..core.text import table

HEADER = ("id", "card", "title", "due")


def line(r):
    return (r["id"], r["card"], r["title"], r["due_on"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
