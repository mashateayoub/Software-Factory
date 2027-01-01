"""How lost items appear in lists."""
from ..core.text import table

HEADER = ("id", "what", "found", "where")


def line(r):
    return (r["id"], r["what"], r["found_on"], r["found_at"])


def as_table(records):
    return table(HEADER, [line(r) for r in records])
